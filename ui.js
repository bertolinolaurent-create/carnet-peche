/* ui.js — navigation, sous-onglets, thème, identité (Bloc 1). Aucune dépendance. */
(function(){
  'use strict';
  const $ = (s, r=document) => r.querySelector(s);
  const $$ = (s, r=document) => [...r.querySelectorAll(s)];

  // Stockage provisoire du thème/nom : remplacé par IndexedDB (store "config") au Bloc 2.
  const cfg = {
    get(k, d){ try{ const v = localStorage.getItem('cp:'+k); return v===null ? d : v; }catch(e){ return d; } },
    set(k, v){ try{ localStorage.setItem('cp:'+k, v); }catch(e){} }
  };

  window.CP = window.CP || {};
  window.CP.toast = function(msg){
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(t._h); t._h = setTimeout(()=>t.classList.remove('show'), 2400);
  };
  window.CP.showTab = showTab;

  function showTab(name){
    $$('.view').forEach(v => v.classList.toggle('active', v.id === 'tab-'+name));
    $$('#tabbar button').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
    window.scrollTo(0,0);
    document.dispatchEvent(new CustomEvent('cp:tab', {detail:name}));
  }
  $('#tabbar').addEventListener('click', e => {
    const b = e.target.closest('button[data-tab]'); if(b) showTab(b.dataset.tab);
  });

  $$('.subtabs').forEach(nav => {
    nav.addEventListener('click', e => {
      const b = e.target.closest('button[data-sub]'); if(!b) return;
      const scope = nav.parentElement;
      $$('button', nav).forEach(x => x.classList.toggle('active', x === b));
      $$('.subview', scope).forEach(v => v.classList.toggle('active', v.dataset.sub === b.dataset.sub));
    });
  });

  const THEME_IC = { sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4"/>', moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>' };
  const themeSvg = k => '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + THEME_IC[k] + '</svg>';
  function applyTheme(t){
    document.documentElement.dataset.theme = t;
    $('#themeBtn').innerHTML = themeSvg(t === 'night' ? 'sun' : 'moon'); $('#themeBtn').setAttribute('aria-label', t === 'night' ? 'Passer en thème clair' : 'Passer en thème sombre');
    $('meta[name="theme-color"]').content = t === 'night' ? '#0B1F3A' : '#F4F8FB';
  }
  applyTheme(cfg.get('theme', 'night'));
  $('#themeBtn').addEventListener('click', () => {
    const t = document.documentElement.dataset.theme === 'night' ? 'day' : 'night';
    applyTheme(t); cfg.set('theme', t);
    document.dispatchEvent(new CustomEvent('cp:theme', {detail:t}));
  });

  // Nom personnalisable
  const nameEl = $('#appName'), nameIn = $('#setName');
  const savedName = cfg.get('name', 'Carnet de pêche');
  nameEl.textContent = savedName; nameIn.value = savedName; document.title = savedName;
  nameIn.addEventListener('change', () => {
    const v = nameIn.value.trim() || 'Carnet de pêche';
    nameEl.textContent = v; document.title = v; cfg.set('name', v);
  });

  // Logo personnalisé (provisoire : stocké en data-URL ; IndexedDB au Bloc 2)
  const logo = $('#logo');
  const savedLogo = cfg.get('logo', null); if(savedLogo) logo.src = savedLogo;
  $('#setLogo').addEventListener('change', e => {
    const f = e.target.files[0]; if(!f) return;
    const r = new FileReader();
    r.onload = () => { logo.src = r.result; cfg.set('logo', r.result); CP.toast('Logo mis à jour'); };
    r.readAsDataURL(f);
  });

  $('#resetLogo').addEventListener('click', () => { try { localStorage.removeItem('cp:logo'); } catch (e) {} logo.src = 'icon.svg?v=2'; if (CP.db) CP.db.cfgSet('logo', null); CP.toast('Logo d\'origine rétabli'); });

  // Strate du leurre : visible uniquement pour le loup
  const sp = $('#fSpecies'), strata = $('#lblStrata');
  const bait = $('#lblBait');
  const lureD = $('#lureDetail'); const syncStrata = () => { strata.hidden = sp.value !== 'Loup'; if (lureD) lureD.hidden = sp.value !== 'Loup'; if (bait) bait.hidden = sp.value !== 'Daurade'; };
  sp.addEventListener('change', syncStrata); syncStrata();

  // Lien direct depuis l'alerte .ics : ?briefing=demain
  if(new URLSearchParams(location.search).get('briefing') === 'demain') showTab('briefing');
})();
