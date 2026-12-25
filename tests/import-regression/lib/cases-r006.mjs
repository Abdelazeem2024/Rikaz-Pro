// cases-r006.mjs — R-006 (Muse F1): a build with no update feed configured said nothing at all,
// so a locally built installer would never update and never tell the shop. The line must appear
// on an unconfigured build, and must not appear on a build that has a feed.
export function updateNoticeCases() {
  return [
    {
      id: 'RU1', group: 'RU',
      title: 'R-006: a build with no update feed says so at boot, and a build with a feed says nothing',
      run: async ctx => {
        // read what the boot itself left, before touching anything
        const booted = await ctx.app.run(`
          const it=NOTIFY_LIST.find(x=>x.key==='update-unconfigured');
          const strip=document.getElementById('notifyStrip');
          return { has:!!it, title:it&&String(it.title||''), detail:it&&String(it.detail||''), sev:it&&it.sev,
                   stripShown: !!strip && strip.style.display!=='none',
                   stripText: strip?String(strip.textContent||'').replace(/\\s+/g,' ').trim().slice(0,300):'',
                   feed:String((typeof UPDATE_CONFIG!=='undefined'&&UPDATE_CONFIG.feedUrl)||'') };`);
        ctx.check('this build has no update feed', booted.feed === '', JSON.stringify(booted.feed));
        ctx.check('the boot raises a notice saying the in-app updates are stopped in this build',
          booted.has === true && /التحديثات داخل البرنامج متوقفة في هذه النسخة/.test(String(booted.title||'')), JSON.stringify({ has: booted.has, title: booted.title }));
        ctx.check('the notice says why, and that no update will arrive from inside the program',
          /لا تحديث من داخل هذه النسخة/.test(String(booted.detail||'')) && /اطلب نسخة قابلة للتحديث/.test(String(booted.detail||'')), String(booted.detail||'').slice(0, 200));
        ctx.check('it is a warning, not a silent information line', booted.sev === 'warn', String(booted.sev));
        ctx.check('and the shop can see it in the notice strip',
          booted.stripShown === true && /التحديثات داخل البرنامج متوقفة/.test(booted.stripText), JSON.stringify({ shown: booted.stripShown, text: booted.stripText }));

        // a build that does have a feed must not carry the line
        const configured = await ctx.app.run(`
          const saved=UPDATE_CONFIG.feedUrl;
          UPDATE_CONFIG.feedUrl='https://updates.example.invalid/rikaz.json';
          const raised=updateNoticeUnconfigured(); notifyRender();
          const after=!!NOTIFY_LIST.find(x=>x.key==='update-unconfigured');
          const strip=document.getElementById('notifyStrip');
          const stripText=strip?String(strip.textContent||''):'';
          UPDATE_CONFIG.feedUrl=saved;
          updateNoticeUnconfigured(); notifyRender();
          const back=!!NOTIFY_LIST.find(x=>x.key==='update-unconfigured');
          return { raised, after, stripText:stripText.replace(/\\s+/g,' ').trim().slice(0,200), back };`);
        ctx.check('a build with a feed raises nothing and clears the line',
          configured.raised === false && configured.after === false, JSON.stringify({ raised: configured.raised, after: configured.after }));
        ctx.check('and the strip no longer carries it on that build',
          !/التحديثات داخل البرنامج متوقفة/.test(configured.stripText), configured.stripText);
        ctx.check('the line follows the build, not the moment: unconfigured again puts it back',
          configured.back === true, String(configured.back));
        return { booted, configured };
      },
    },
  ];
}
