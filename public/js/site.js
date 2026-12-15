// Mobile nav
document.querySelectorAll('.nav-toggle').forEach(b=>b.addEventListener('click',()=>{
  const n=document.getElementById('nav');const o=n.classList.toggle('open');b.setAttribute('aria-expanded',o);
}));
// Club sign-up form -> /api/subscribe (double opt-in)
const f=document.getElementById('club-form');
if(f){
  const ts=f.querySelector('input[name="ts"]');if(ts)ts.value=String(Date.now());
  const m=document.getElementById('form-msg'),btn=document.getElementById('club-submit');
  const show=(cls,html)=>{m.className='form-msg '+cls;m.innerHTML=html;};
  f.addEventListener('submit',async e=>{
    e.preventDefault();
    if(!f.reportValidity())return;
    btn.disabled=true;const label=btn.textContent;btn.textContent='Sending…';
    try{
      const body=new URLSearchParams(new FormData(f));
      const r=await fetch('/api/subscribe/',{method:'POST',headers:{'Accept':'application/json'},body});
      const j=await r.json().catch(()=>({}));
      if(r.ok&&j.ok){
        f.closest('.form-card').classList.add('done');
        show('ok','<strong>Nearly there! Check your inbox.</strong><br>We&#8217;ve emailed <strong>'+(j.email||'your address').replace(/[<>&"]/g,'')+'</strong>. New here? Tap the button in that email and your free pack opens straight away. Already in the Club? We&#8217;ve re-sent your download links. Can&#8217;t see it after a few minutes? Check your spam or promotions folder.');
      }else{
        show('err',j.error||'Sorry, something went wrong. Please try again in a minute.');
        btn.disabled=false;btn.textContent=label;
      }
    }catch(_){
      show('err','We couldn&#8217;t reach the server. Check your connection and try again.');
      btn.disabled=false;btn.textContent=label;
    }
  });
}
// Contact form -> /api/contact (grown-ups only; recipient is server-side)
const cf=document.getElementById('contact-form');
if(cf){
  const ts=cf.querySelector('input[name="ts"]');if(ts)ts.value=String(Date.now());
  const m=document.getElementById('contact-msg'),btn=document.getElementById('contact-submit');
  const show=(cls,html)=>{m.className='form-msg '+cls;m.innerHTML=html;};
  cf.addEventListener('submit',async e=>{
    e.preventDefault();
    if(!cf.reportValidity())return;
    btn.disabled=true;const label=btn.textContent;btn.textContent='Sending…';
    try{
      const r=await fetch('/api/contact/',{method:'POST',headers:{'Accept':'application/json'},body:new URLSearchParams(new FormData(cf))});
      const j=await r.json().catch(()=>({}));
      if(r.ok&&j.ok){cf.closest('.form-card').classList.add('done');show('ok','<strong>Thanks, your message is in.</strong><br>We&#8217;ll get back to you soon.');}
      else{show('err',(j.error||'Sorry, something went wrong. Please try again in a minute.').replace(/[<>&]/g,''));btn.disabled=false;btn.textContent=label;}
    }catch(_){show('err','We couldn&#8217;t reach the server. Check your connection and try again.');btn.disabled=false;btn.textContent=label;}
  });
}
