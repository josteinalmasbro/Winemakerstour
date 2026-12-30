(() => {
  const normalize=s=>String(s||'').toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'').replace(/ø/g,'o').replace(/æ/g,'ae').replace(/[^a-z0-9]+/g,' ').trim();
  const defaults={
    'tromso|clarion hotel the edge':'https://www.strawberry.no/hotell/norge/tromso/clarion-hotel-the-edge/',
    'tonsberg|quality hotel tonsberg':'https://www.strawberry.no/hotell/norge/tonsberg/quality-hotel-tonsberg/',
    'drammen|quality hotel river station':'https://www.strawberry.no/hotell/norge/drammen/quality-hotel-river-station/'
  };
  // Addresses verified against the three hotels' official Strawberry listings.
  const addresses={
    'tromso|clarion hotel the edge':'Kaigata 6, 9008 Tromsø',
    'tonsberg|quality hotel tonsberg':'Ollebukta 3, 3126 Tønsberg',
    'drammen|quality hotel river station':'Doktor Hansteins gate 7, 3044 Drammen'
  };
  const safe=s=>{try{const u=new URL(s);return u.protocol==='https:'&&!u.username&&!u.password?u.href:'';}catch{return '';}};
  const defaultFor=d=>defaults[normalize(d.city)+'|'+normalize(d.venue)]||'';
  const resolve=d=>safe(d.hotelUrl)||defaultFor(d);
  const defaultAddress=d=>addresses[normalize(d.city)+'|'+normalize(d.venue)]||'';
  const address=d=>String(d.hotelAddress||'').trim()||defaultAddress(d);
  const directions=d=>{
    const addr=address(d);if(!addr)return '';
    return 'https://www.google.com/maps/dir/?api=1&destination='+encodeURIComponent([d.venue,addr,'Norge'].filter(Boolean).join(', '));
  };
  const available=d=>!!(resolve(d)||address(d));
  window.WMT_HOTEL_LINKS={resolve,defaultFor,safe,address,defaultAddress,directions,available};
})();
