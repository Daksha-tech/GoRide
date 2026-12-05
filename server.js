const http = require("http");
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "public");
const types = {".html":"text/html; charset=utf-8",".css":"text/css; charset=utf-8",".js":"text/javascript; charset=utf-8",".json":"application/json"};
http.createServer((req,res)=>{
  let pathname = decodeURIComponent((req.url || "/").split("?")[0]);
  if(pathname === "/") pathname = "/index.html";
  const target = path.resolve(root, "." + pathname);
  if(!target.startsWith(root + path.sep) && target !== path.join(root,"index.html")){
    res.writeHead(403); return res.end("Forbidden");
  }
  fs.readFile(target,(err,data)=>{
    if(err){res.writeHead(404,{"Content-Type":"text/plain"});return res.end("Not found");}
    res.writeHead(200,{"Content-Type":types[path.extname(target)]||"application/octet-stream"});
    res.end(data);
  });
}).listen(3000,"0.0.0.0",()=>console.log("GoRide running at http://localhost:3000"));
