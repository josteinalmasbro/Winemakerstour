(() => {
  const normalize=s=>String(s||'').toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'').replace(/ø/g,'o').replace(/æ/g,'ae').replace(/[^a-z0-9]+/g,' ').trim();
  const defaults={
    'tromso|clarion hotel the edge':'https://www.strawberry.no/hotell/norge/tromso/clarion-hotel-the-edge/',
    'tonsberg|quality hotel tonsberg':'https://www.strawberry.no/hotell/norge/tonsberg/quality-hotel-tonsberg/',
    'drammen|quality hotel river station':'https://www.strawberry.no/hotell/norge/drammen/quality-hotel-river-station/'
  };
  const safe=s=>{try{const u=new URL(s);return u.protocol==='https:'&&!u.username&&!u.password?u.href:'';}catch{return '';}};
  const defaultFor=d=>defaults[normalize(d.city)+'|'+normalize(d.venue)]||'';
  const resolve=d=>safe(d.hotelUrl)||defaultFor(d);
  window.WMT_HOTEL_LINKS={resolve,defaultFor,safe};
})();
