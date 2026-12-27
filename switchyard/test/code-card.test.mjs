import test from "node:test";
import assert from "node:assert/strict";
import {createServer} from "node:http";
import cards from "../electron/code-card.cjs";

test("delivery links include the exact path, exclude reference links, credentials and unsafe hosts",()=>{
  const url="https://example.org/site/demo";
  assert.equal(cards.target("Docs https://example.org/docs\n\n**Open the app** · <"+url+">").href,url);
  assert.equal(cards.target("**[Open local preview ↗](http://127.0.0.1:5371/)** · <http://127.0.0.1:5371/>").port,"5371");
  assert.equal(cards.target("Open http://localhost:5173").href,"http://localhost:5173/");
  for(const link of ["file:///tmp/a","http://localhost:80","https://10.0.0.1","https://user@example.org","https://example.org/?token=abc","https://169.254.169.254","https://[::1]"]) {
    assert.equal(cards.target("Open "+link),undefined);
  }
  assert.equal(cards.target("### Try it\n\n1. Open [Studio]("+url+")").href,url);
  assert.equal(cards.target("See "+url),undefined);
  assert.equal(cards.target("Failed to open "+url),undefined);
  assert.equal(cards.target("~~~\nOpen "+url+"\n~~~"),undefined);
});

test("only the document head supplies metadata",()=>{
  assert.deepEqual(cards.metadata(`<title>Generic</title><!-- <meta property="og:image" content="bad.jpg"> -->
    <meta content='A &amp; B' property="OG:title"><meta property="og:image" content="/studio.png">
    <body><meta property="og:image" content="wrong.jpg">`),{title:"A & B",image:"/studio.png"});
});

test("missing images degrade to the page title, blocked or offline pages do not break delivery",async t=>{
  const hits=[];
  const server=createServer((req,res)=>{
    hits.push(req.url);
    if(req.url==="/demo/cover.png") return res.writeHead(404).end();
    if(req.url==="/redirect") return res.writeHead(302,{Location:"/unrelated"}).end();
    const image=req.url==="/demo/"?"cover.png":"http://localhost:"+server.address().port+"/other";
    res.writeHead(200,{"Content-Type":"text/html"});
    res.end('<title>Demo</title><meta property="og:image" content="'+image+'">');
  });
  await new Promise(ok=>server.listen(0,"127.0.0.1",ok));
  t.after(()=>server.close());
  const base="http://127.0.0.1:"+server.address().port;
  for(const path of ["/demo/","/other-port"]) {
    const url=base+path;
    assert.deepEqual(await cards.cardFor(new URL(url),AbortSignal.timeout(1500)),{title:"Demo",url});
  }
  assert.equal(await cards.cardFor(new URL(base+"/redirect"),AbortSignal.timeout(1500)),undefined);
  assert.equal(await cards.cardFor(new URL(base),AbortSignal.abort()),undefined);
  assert.deepEqual(hits,["/demo/","/demo/cover.png","/other-port","/redirect"]);
});

test("explicit URL requests and standalone launch replies",()=>{
  for(const prompt of ["send url","Send URL!","Can you send me the link again?","preview link","URL"]) assert.ok(cards.requestsLink(prompt),prompt);
  assert.equal(cards.requestsLink("check the URL parser"),false);
  for(const line of ["**http://localhost:5180/**","Open it here: http://localhost:5180/","[Tangerine](http://localhost:5180/)","<http://localhost:5180/>"]) {
    assert.equal(cards.target(line+"\n\nThis is the address from earlier.").href,"http://localhost:5180/");
  }
});

test("localhost can reach an IPv6-only app and use its declared icon without og:image",async t=>{
  const server=createServer((req,res)=>{
    if(req.url==="/fruit.svg") return res.writeHead(200,{"Content-Type":"image/svg+xml"}).end('<svg xmlns="http://www.w3.org/2000/svg"/>');
    res.writeHead(200,{"Content-Type":"text/html"}).end('<meta property="og:title" content="Tangerine"><link rel="icon" href="/fruit.svg">');
  });
  await new Promise((ok,fail)=>server.once("error",fail).listen(0,"::1",ok));
  t.after(()=>server.close());
  const card=await cards.cardFor(new URL("http://localhost:"+server.address().port+"/"),AbortSignal.timeout(2500));
  assert.equal(card.title,"Tangerine");
  assert.match(card.icon,/^data:image[/]svg[+]xml;base64,/);
});
