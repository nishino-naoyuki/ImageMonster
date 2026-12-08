@echo off
cd /d "%~dp0"
start "" http://localhost:8000/IMAMON_simulator_V19.html
where python >nul 2>&1
if %errorlevel%==0 (
  python -m http.server 8000
  exit /b
)
where node >nul 2>&1
if %errorlevel%==0 (
  node -e "const http=require('http'),fs=require('fs'),path=require('path');const root=process.cwd();const mime={'.html':'text/html; charset=utf-8','.js':'application/javascript','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.css':'text/css','.svg':'image/svg+xml'};http.createServer((req,res)=>{const u=decodeURIComponent((req.url||'/').split('?')[0]);const fp=path.join(root,u==='/'?'IMAMON_simulator_V19.html':u);if(!fp.startsWith(root)||!fs.existsSync(fp)||fs.statSync(fp).isDirectory()){res.writeHead(404);res.end('Not found');return;}res.writeHead(200,{'Content-Type':mime[path.extname(fp).toLowerCase()]||'application/octet-stream'});fs.createReadStream(fp).pipe(res);}).listen(8000,'127.0.0.1',()=>console.log('V19 server: http://localhost:8000/IMAMON_simulator_V19.html'));"
  exit /b
)
echo Python or Node.js is required to start the local server.
pause
