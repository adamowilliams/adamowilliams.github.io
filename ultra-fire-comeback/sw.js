'use strict';
const CACHE='ultra-fire-comeback-shell-v11';
const PREFIX='ultra-fire-comeback-shell-';
const root=new URL('./',self.location.href);
const assets=['./index.html','./manifest.webmanifest','./icon-192.svg','./icon-512.svg','./exercise-sheet-a.webp','./exercise-sheet-b.webp','./exercise-sheet-c.webp','./exercise-sheet-d.webp','./exercise-sheet-e.webp','./exercise-sheet-f.webp','./exercise-sheet-g.webp','./exercise-sheet-h.webp','./exercise-sheet-i.webp'].map(p=>new URL(p,root).href);
self.addEventListener('install',e=>e.waitUntil((async()=>{const c=await caches.open(CACHE);await c.addAll(assets.map(u=>new Request(u,{cache:'reload'})));await self.skipWaiting()})()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{for(const k of await caches.keys())if(k.startsWith(PREFIX)&&k!==CACHE)await caches.delete(k);await self.clients.claim()})()));
self.addEventListener('fetch',e=>{const r=e.request,u=new URL(r.url);if(r.method!=='GET'||u.origin!==root.origin||!u.pathname.startsWith(root.pathname))return;if(r.mode==='navigate'){e.respondWith((async()=>{const c=await caches.open(CACHE);try{const a=await fetch(r);if(a.ok){if(u.pathname===root.pathname||u.pathname===new URL('./index.html',root).pathname)await c.put(assets[0],a.clone());return a}return (await c.match(assets[0]))||a}catch{return (await c.match(assets[0]))||Response.error()}})());return}if(!assets.includes(u.href))return;e.respondWith((async()=>{const c=await caches.open(CACHE);return (await c.match(r))||fetch(r)})())});
