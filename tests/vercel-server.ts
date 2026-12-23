// Runs the function that Vercel runs, on this computer. Only for tests.
import http from "node:http";
import handler from "../api/index.js";

http.createServer((req, res) => { void handler(req, res); }).listen(Number(process.env.PORT));
