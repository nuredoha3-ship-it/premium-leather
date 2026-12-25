const json = (data, status=200, headers={}) => new Response(JSON.stringify(data), {
  status, headers: { "content-type":"application/json; charset=utf-8", "cache-control":"no-store", ...headers }
});
const corsHeaders = { "access-control-allow-origin":"*", "access-control-allow-methods":"GET,POST,PUT,DELETE,OPTIONS", "access-control-allow-headers":"Content-Type" };
const enc = new TextEncoder();
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
async function hashPassword(password, salt) {
  const s = salt || crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({name:"PBKDF2", salt:s, iterations:150000, hash:"SHA-256"}, key, 256);
  return `${b64(s)}:${b64(bits)}`;
}
async function verifyPassword(password, stored) {
  const [salt64, expected] = (stored||"").split(":");
  if (!salt64 || !expected) return false;
  const salt = Uint8Array.from(atob(salt64), c=>c.charCodeAt(0));
  const actual = await hashPassword(password, salt);
  return actual.split(":")[1] === expected;
}
async function tokenFor(email, secret) {
  const data = `${email}.${Date.now()}.${crypto.randomUUID()}`;
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), {name:"HMAC",hash:"SHA-256"}, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(data));
  return `${btoa(data)}.${b64(sig)}`;
}
async function validToken(token, secret, db) {
  try {
    const [payload, sig] = token.split(".");
    const data = atob(payload);
    const [email, ts] = data.split(".");
    if (Date.now()-Number(ts)>7*24*60*60*1000) return false;
    const key = await crypto.subtle.importKey("raw", enc.encode(secret), {name:"HMAC",hash:"SHA-256"}, false, ["verify"]);
    const raw = Uint8Array.from(atob(sig), c=>c.charCodeAt(0));
    const ok = await crypto.subtle.verify("HMAC", key, raw, enc.encode(data));
    if (!ok) return false;
    const admin = await db.prepare("SELECT id FROM admins WHERE email=?").bind(email).first();
    return !!admin;
  } catch { return false; }
}
const slugify = s => (String(s||"product").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"") || "item") + "-" + Math.random().toString(36).slice(2,6);
async function body(req){ try{return await req.json()}catch{return {}} }
async function requireAdmin(req, env) {
  const cookie = req.headers.get("Cookie")||"";
  const token = cookie.split(";").map(x=>x.trim()).find(x=>x.startsWith("pl_session="))?.slice(11);
  return token && env.SESSION_SECRET && await validToken(token, env.SESSION_SECRET, env.DB);
}
async function route(req, env) {
  const url = new URL(req.url), path=url.pathname, method=req.method;
  if (method==="OPTIONS") return new Response(null,{headers:corsHeaders});
  if (path==="/api/health") return json({ok:true,store:env.STORE_NAME||"Premium Leather",time:new Date().toISOString()});
  if (path==="/api/setup" && method==="POST") {
    if (!env.SETUP_KEY || req.headers.get("x-setup-key")!==env.SETUP_KEY) return json({error:"Setup key invalid"},403);
    const count=await env.DB.prepare("SELECT COUNT(*) n FROM admins").first();
    if (count.n>0) return json({error:"Admin already exists. Use admin login."},409);
    const b=await body(req);
    if (!b.email || !b.password || String(b.password).length<10) return json({error:"Email and password (minimum 10 characters) required"},400);
    const h=await hashPassword(b.password);
    await env.DB.prepare("INSERT INTO admins(email,password_hash) VALUES(?,?)").bind(String(b.email).toLowerCase(),h).run();
    return json({ok:true,message:"Admin created. Please log in."});
  }
  if (path==="/api/login" && method==="POST") {
    const b=await body(req), email=String(b.email||"").toLowerCase();
    const admin=await env.DB.prepare("SELECT * FROM admins WHERE email=?").bind(email).first();
    if (!admin || !await verifyPassword(String(b.password||""),admin.password_hash)) return json({error:"ইমেইল অথবা পাসওয়ার্ড সঠিক নয়"},401);
    const token=await tokenFor(email,env.SESSION_SECRET||"missing-secret");
    return json({ok:true,email},{ "set-cookie":`pl_session=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=604800`});
  }
  if (path==="/api/logout" && method==="POST") return json({ok:true},{ "set-cookie":"pl_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0" });
  if (path.startsWith("/api/admin/")) {
    if (!await requireAdmin(req,env)) return json({error:"অনুমতি নেই। আবার লগইন করুন।"},401);
  }
  if (path==="/api/products" && method==="GET") {
    const rows=await env.DB.prepare("SELECT * FROM products WHERE active=1 ORDER BY id DESC").all();
    return json(rows.results||[]);
  }
  if (path==="/api/admin/products" && method==="GET") {
    const rows=await env.DB.prepare("SELECT * FROM products ORDER BY id DESC").all(); return json(rows.results||[]);
  }
  if (path==="/api/admin/products" && method==="POST") {
    const b=await body(req), slug=slugify(b.name);
    if (!b.name || Number(b.price)<0) return json({error:"পণ্যের নাম ও সঠিক দাম দিন"},400);
    const r=await env.DB.prepare("INSERT INTO products(name,slug,description,price,compare_price,image_url,category,sizes,colors,stock,active) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
      .bind(b.name,slug,b.description||"",Number(b.price),Number(b.compare_price||0),b.image_url||"",b.category||"Shoes",JSON.stringify(b.sizes||[]),JSON.stringify(b.colors||[]),Number(b.stock||0),b.active===false?0:1).run();
    return json({ok:true,id:r.meta.last_row_id});
  }
  const prodMatch=path.match(/^\/api\/admin\/products\/(\d+)$/);
  if (prodMatch && method==="PUT") {
    const b=await body(req);
    await env.DB.prepare("UPDATE products SET name=?,description=?,price=?,compare_price=?,image_url=?,category=?,sizes=?,colors=?,stock=?,active=? WHERE id=?")
      .bind(b.name,b.description||"",Number(b.price),Number(b.compare_price||0),b.image_url||"",b.category||"Shoes",JSON.stringify(b.sizes||[]),JSON.stringify(b.colors||[]),Number(b.stock||0),b.active===false?0:1,Number(prodMatch[1])).run();
    return json({ok:true});
  }
  if (prodMatch && method==="DELETE") { await env.DB.prepare("DELETE FROM products WHERE id=?").bind(Number(prodMatch[1])).run(); return json({ok:true}); }
  if (path==="/api/checkout" && method==="POST") {
    const b=await body(req);
    if (!b.customer_name || !b.phone || !b.address || !Array.isArray(b.items) || !b.items.length) return json({error:"নাম, ফোন, ঠিকানা ও পণ্য প্রয়োজন"},400);
    let subtotal=0, normalized=[];
    for (const item of b.items) {
      const p=await env.DB.prepare("SELECT id,name,price,stock FROM products WHERE id=? AND active=1").bind(Number(item.id)).first();
      const qty=Math.max(1,Math.min(20,Number(item.quantity)||1));
      if (!p || p.stock<qty) return json({error:`${p?.name||"পণ্য"}-এর পর্যাপ্ত স্টক নেই`},400);
      subtotal+=p.price*qty; normalized.push({id:p.id,name:p.name,price:p.price,quantity:qty,size:item.size||"",color:item.color||""});
    }
    const fee= subtotal>=3000?0:Number((await env.DB.prepare("SELECT value FROM settings WHERE key='delivery_fee'").first())?.value||80);
    const total=subtotal+fee, orderNo="PL"+Date.now().toString().slice(-9);
    const stmts=normalized.map(x=>env.DB.prepare("UPDATE products SET stock=stock-? WHERE id=?").bind(x.quantity,x.id));
    stmts.push(env.DB.prepare("INSERT INTO orders(order_number,customer_name,phone,address,district,note,items_json,subtotal,delivery_fee,total,payment_method) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
      .bind(orderNo,b.customer_name,b.phone,b.address,b.district||"",b.note||"",JSON.stringify(normalized),subtotal,fee,total,"COD"));
    await env.DB.batch(stmts);
    return json({ok:true,order_number:orderNo,total});
  }
  if (path==="/api/admin/orders" && method==="GET") { const r=await env.DB.prepare("SELECT * FROM orders ORDER BY id DESC LIMIT 200").all(); return json(r.results||[]); }
  const orderMatch=path.match(/^\/api\/admin\/orders\/(\d+)$/);
  if (orderMatch && method==="PUT") { const b=await body(req); const allowed=["pending","confirmed","processing","shipped","delivered","cancelled"]; if(!allowed.includes(b.status))return json({error:"Invalid status"},400); await env.DB.prepare("UPDATE orders SET status=? WHERE id=?").bind(b.status,Number(orderMatch[1])).run(); return json({ok:true}); }
  if (path==="/api/admin/stats" && method==="GET") {
    const [p,o,s]=await Promise.all([env.DB.prepare("SELECT COUNT(*) n FROM products").first(),env.DB.prepare("SELECT COUNT(*) n FROM orders").first(),env.DB.prepare("SELECT COALESCE(SUM(total),0) n FROM orders WHERE status!='cancelled'").first()]);
    return json({products:p.n,orders:o.n,revenue:s.n});
  }
  if (path==="/api/admin/landing-pages" && method==="GET") { const r=await env.DB.prepare("SELECT * FROM landing_pages ORDER BY id DESC").all(); return json(r.results||[]); }
  if (path==="/api/admin/landing-pages" && method==="POST") {
    const b=await body(req); if(!b.title)return json({error:"Title required"},400);
    const slug=slugify(b.slug||b.title);
    const r=await env.DB.prepare("INSERT INTO landing_pages(title,slug,headline,subheadline,hero_image,button_text,product_ids,published) VALUES(?,?,?,?,?,?,?,?)")
      .bind(b.title,slug,b.headline||"",b.subheadline||"",b.hero_image||"",b.button_text||"এখনই অর্ডার করুন",JSON.stringify(b.product_ids||[]),b.published?1:0).run();
    return json({ok:true,id:r.meta.last_row_id,slug});
  }
  const lp=path.match(/^\/api\/admin\/landing-pages\/(\d+)$/);
  if(lp&&method==="DELETE"){await env.DB.prepare("DELETE FROM landing_pages WHERE id=?").bind(Number(lp[1])).run();return json({ok:true});}
  if(path.startsWith("/p/")&&method==="GET"){
    const slug=path.slice(3), page=await env.DB.prepare("SELECT * FROM landing_pages WHERE slug=? AND published=1").bind(slug).first();
    if(!page)return json({error:"Not found"},404);
    return json(page);
  }
  return env.ASSETS.fetch(req);
}
export default { async fetch(req,env){ try { const r=await route(req,env); const h=new Headers(r.headers); for(const [k,v] of Object.entries(corsHeaders)) if(!h.has(k))h.set(k,v); return new Response(r.body,{status:r.status,headers:h}); } catch(e){ return json({error:"Server error",detail:env.ENVIRONMENT==="development"?String(e):"অনুগ্রহ করে পরে চেষ্টা করুন"},500,corsHeaders); } } };
