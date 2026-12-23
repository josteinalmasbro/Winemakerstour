// The chain is venue identification, not a claim of sponsorship.
// Logos are fixed local assets; chains without a cleared/available logo use text.
(() => {
  const chains = {
    strawberry:{name:'Strawberry',image:'/img/strawberry-logo.png'},
    scandic:{name:'Scandic',image:'/img/hotel-chains/scandic.svg',light:true},
    thon:{name:'Thon Hotels',image:'/img/hotel-chains/thon.svg'},
    'radisson-blu':{name:'Radisson Blu',image:'/img/hotel-chains/radisson-blu.svg',light:true},
    radisson:{name:'Radisson Hotels',image:'/img/hotel-chains/radisson.svg'},
    'best-western':{name:'Best Western',image:'/img/hotel-chains/best-western.svg',light:true},
    first:{name:'First Hotels'},
    'classic-norway':{name:'Classic Norway Hotels'},
    'de-historiske':{name:'De Historiske'},
    marriott:{name:'Marriott'},
    hilton:{name:'Hilton'},
    'norlandia':{name:'Norlandia'}
  };
  function detect(name){
    const s=String(name||'').trim();
    for(const [key,re] of [
      ['strawberry',/^(?:Strawberry|Clarion(?:\s|$)|Quality(?:\s|$)|Comfort(?:\s|$)|Home Hotel\b)/i],
      ['scandic',/\bScandic\b/i],['thon',/^Thon\b/i],
      ['radisson-blu',/\bRadisson Blu\b/i],['radisson',/\bRadisson\b/i],
      ['best-western',/\b(?:Best Western|BW Signature Collection|BW Premier Collection)\b/i],
      ['first',/^First Hotel\b/i],['classic-norway',/\bClassic Norway\b/i],
      ['de-historiske',/\bDe Historiske\b/i],['marriott',/\bMarriott\b/i],
      ['hilton',/\bHilton\b/i],['norlandia',/^Norlandia\b/i]
    ])if(re.test(s))return key;
    return '';
  }
  function resolve(d){
    if(d.chain==='none')return null;
    return chains[d.chain||detect(d.venue)]||null;
  }
  function badge(chain){
    const label=document.createElement('span');label.className='chain-name';label.textContent=chain.name;
    if(!chain.image)return label;
    const image=document.createElement('img');image.className='chain'+(chain.light?' chain-light':'');image.alt=chain.name;image.src=chain.image;
    image.addEventListener('error',()=>image.replaceWith(label),{once:true});return image;
  }
  window.WMT_HOTEL_CHAINS={chains,detect,resolve,badge};
})();
