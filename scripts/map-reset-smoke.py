"""Run with Python Playwright and Chromium. Only loopback API fixtures receive requests."""
import json
import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit
from urllib.request import urlopen
from functools import lru_cache
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
@lru_cache(maxsize=256)
def asset(url):
    with urlopen(url, timeout=20) as response:
        return response.headers.get_content_type(), response.read()

class FixtureHandler(SimpleHTTPRequestHandler):
    def do_GET(self):
        if not self.path.startswith("/test-asset/"):
            return super().do_GET()
        url = self.path.removeprefix("/test-asset/")
        if not url.startswith(("https://unpkg.com/maplibre-gl@4.7.1/dist/", "https://tile.openstreetmap.org/")):
            return self.send_error(404)
        try:
            mime, body = asset(url)
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(body)
        except OSError:
            self.send_error(502)

server = ThreadingHTTPServer(("127.0.0.1", 0), partial(FixtureHandler, directory=root / "public"))
Thread(target=server.serve_forever, daemon=True).start()
origin = f"http://127.0.0.1:{server.server_port}"
user = {"id": "fixture", "name": "Test Passenger", "role": "passenger"}
state = dict(user=user, driver={"online": False}, applications=[], rides=[], locations=[])

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=os.getenv("CHROMIUM", "/usr/bin/chromium"),
                                         args=["--no-sandbox", "--enable-unsafe-swiftshader"])
    for width, height in [(390, 844), (1440, 900)]:
        page = browser.new_page(viewport={"width": width, "height": height}, ignore_https_errors=True)
        rides = []
        resets = []
        def fixture(route):
            path = urlsplit(route.request.url).path
            status = 200
            data = {}
            if path == "/api/auth/session":
                data = {"user": user if not page.url.endswith("/auth.html") else None}
            elif path == "/api/state":
                data = state
            elif path == "/api/rides" and route.request.method == "POST":
                rides.append(route.request.post_data_json)
                data = {"id": "LOCAL-1"}
            elif path.endswith("/request-password-reset"):
                resets.append("requested")
            elif path.endswith("/email-otp/reset-password"):
                status = 200 if route.request.post_data_json["otp"] == "123456" else 400
                resets.append(status)
            elif path.endswith("/locations"):
                data = {"locations": []}
            route.fulfill(status=status, content_type="application/json", body=json.dumps(data))
        page.route("https://**/*", lambda route: route.abort())
        page.route("https://unpkg.com/maplibre-gl@4.7.1/dist/**", lambda route: route.fulfill(status=302,headers={"Location":origin+"/test-asset/"+route.request.url,"Access-Control-Allow-Origin":"*"}))
        page.route("https://tile.openstreetmap.org/**", lambda route: route.fulfill(status=302,headers={"Location":origin+"/test-asset/"+route.request.url,"Access-Control-Allow-Origin":"*"}))
        page.route(origin + "/api/**", fixture)
        page.add_init_script("Object.defineProperty(navigator,'geolocation',{value:{getCurrentPosition:(ok,fail)=>fail({code:1})}})")
        page.goto(origin, wait_until="domcontentloaded", timeout=120000)
        query = page.locator("#cityQuery")
        query.fill("unknown fixture")
        expect(page.locator("#cityStatus")).to_contain_text("No matching")
        query.fill("araniko")
        query.press("ArrowDown")
        page.keyboard.press("Enter")
        expect(page.locator("#cityName")).to_have_text("Arniko College")
        expect(page.locator("#map-bg .maplibregl-marker")).to_be_visible(timeout=20000)
        page.wait_for_function("performance.getEntriesByType('resource').some(r=>r.name.includes('tile.openstreetmap.org') && r.duration>0)")
        page.wait_for_function("!document.getAnimations().some(a=>a.effect?.target===document.querySelector('#ride') && a.playState==='running')")
        if os.getenv("REVIEW_DIR"):
            page.screenshot(path=f"{os.environ['REVIEW_DIR']}/map-{width}.png")
        page.locator("#cityRide").click()
        expect(page.locator("#destination")).to_have_value("Arniko College")
        assert not rides
        page.locator("#pickup").fill("Manual fixture pickup")
        page.locator("#bookingForm button[type=submit]").click()
        expect(page.locator("#rideStatus")).to_contain_text("LOCAL-1")
        assert len(rides) == 1 and rides[0]["pickupCoords"] is None
        assert rides[0]["destinationCoords"] == {"lat": 26.4451847, "lng": 87.2800537}
        page.goto(origin + "/auth.html")
        page.locator("#toggleMode").click()
        page.locator("#forgot").click()
        page.locator("#recoveryEmail").fill("passenger@example.invalid")
        page.locator("#recoverySubmit").click()
        expect(page.locator("#message")).to_contain_text("If this address")
        page.locator("#recoveryPassword").fill("fixture-only-password")
        for code in ["999999", "123456"]:
            page.locator("#recoveryCode").fill(code)
            page.locator("#recoverySubmit").click()
            expect(page.locator("#message")).to_contain_text("Could not reset" if code == "999999" else "Password updated")
        assert resets == ["requested", 400, 200]
        print(f"PASS passenger booking and managed reset fixtures at {width}x{height}")
        page.close()
server.shutdown()
