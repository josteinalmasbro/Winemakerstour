(() => {
  'use strict';
  const dlg=document.getElementById('hotelinquirydlg'), form=document.getElementById('hotelform');
  const city=form.elements.city, hotel=form.elements.hotel, list=document.getElementById('hi-results'), hint=document.getElementById('hi-hint'), msg=document.getElementById('hi-msg'), btn=form.querySelector('button[type=submit]');
  let timer,ctrl,serial=0,results=[],active=-1,chosen=null;
  function close(){clearTimeout(timer);ctrl?.abort();serial++;results=[];active=-1;list.hidden=true;list.replaceChildren();hotel.setAttribute('aria-expanded','false');hotel.removeAttribute('aria-activedescendant');}
  function select(h){close();chosen=h;hotel.value=h.name;hint.textContent=h.address?'Valgt: '+h.address:'Hotell valgt.';}
  function move(i){active=Math.max(0,Math.min(i,results.length-1));[...list.children].forEach((b,j)=>b.setAttribute('aria-selected',String(j===active)));if(list.children[active]){hotel.setAttribute('aria-activedescendant',list.children[active].id);list.children[active].scrollIntoView({block:'nearest'});}}
  function cityChanged(){close();chosen=null;hotel.value='';hotel.disabled=city.value.trim().length<2;hotel.placeholder=hotel.disabled?'Velg by først':'Søk etter hotell i '+city.value.trim();hint.textContent=hotel.disabled?'Velg eller skriv inn by først.':'Begynn å skrive hotellnavnet. Søk avgrenset til '+city.value.trim()+'.';}
  async function search(q,place,seq){
    if(seq!==serial)return;ctrl=new AbortController();hint.textContent='Søker i '+place+' …';
    try{
      const r=await fetch('/api/hotels?'+new URLSearchParams({public:'1',city:place,q}),{signal:ctrl.signal});const j=await r.json();
      if(seq!==serial||city.value.trim()!==place)return;if(!r.ok)throw new Error('Søket er ikke tilgjengelig');
      results=Array.isArray(j.hotels)?j.hotels:[];active=-1;list.replaceChildren();
      results.forEach((h,i)=>{const b=document.createElement('button');b.type='button';b.id='hi-option-'+i;b.tabIndex=-1;b.setAttribute('role','option');b.setAttribute('aria-selected','false');b.textContent=h.name;const sm=document.createElement('small');sm.textContent=h.address||h.city||'';b.append(sm);b.addEventListener('pointerdown',e=>e.preventDefault());b.addEventListener('click',()=>select(h));list.append(b);});
      list.hidden=!results.length;hotel.setAttribute('aria-expanded',String(results.length>0));
      hint.textContent=results.length?'Velg hotellet ditt · Brønnøysundregistrene':'Ingen treff i '+place+'. Du kan skrive inn hotellnavnet manuelt.';
    } catch(e){if(e.name==='AbortError'||seq!==serial)return;hint.textContent='Hotelloppslaget er midlertidig utilgjengelig. Skriv inn navnet manuelt.';}
  }
  city.addEventListener('input',cityChanged);
  hotel.addEventListener('input',()=>{close();chosen=null;const q=hotel.value.trim(),place=city.value.trim();if(q.length<2||place.length<2){hint.textContent='Skriv minst to tegn i hotellnavnet.';return;}const seq=serial;timer=setTimeout(()=>search(q,place,seq),350);});
  hotel.addEventListener('keydown',e=>{if(e.key==='Escape'&&!list.hidden){e.preventDefault();e.stopPropagation();close();return;}if(list.hidden)return;if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();move(active+(e.key==='ArrowDown'?1:-1));}else if(e.key==='Enter'&&active>=0){e.preventDefault();select(results[active]);}});
  hotel.addEventListener('blur',e=>{if(!list.contains(e.relatedTarget))close();});
  dlg.addEventListener('close',close);
  document.addEventListener('click',e=>{if(!e.target.closest('[data-hotel-inquiry]')||dlg.open)return;document.querySelectorAll('dialog[open]:not([data-close-only])').forEach(d=>d.close());dlg.showModal();city.focus();});
  form.addEventListener('submit',async e=>{
    e.preventDefault();if(!form.reportValidity())return;
    const data=Object.fromEntries(new FormData(form));data.consent=form.elements.consent.checked;data.capacity=Number(data.capacity);
    data.address=chosen?.name===hotel.value?chosen.address||'':'';data.hotelId=chosen?.name===hotel.value?chosen.id||'':'';
    btn.disabled=true;msg.className='msg';msg.textContent='Sender …';
    try{const r=await fetch('/api/hotel-inquiries',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});const j=await r.json();if(!r.ok||!j.ok)throw new Error(j.error||'Henvendelsen ble ikke sendt. Prøv igjen.');form.reset();cityChanged();msg.className='msg hotel-success';msg.textContent='Takk! Henvendelsen er mottatt. Vi tar kontakt.';}
    catch(err){msg.className='msg hotel-error';msg.textContent=err.message||'Noe gikk galt. Prøv igjen.';}finally{btn.disabled=false;}
  });
})();
