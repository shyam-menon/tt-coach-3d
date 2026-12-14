// Run against the local dev build. Distances are in metres.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--enable-unsafe-swiftshader']
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://localhost:8765/dev/index.html');
    await page.waitForFunction(() => window.__tt?.stage.demo && window.__tt.stage.L.meshHand);
    for (const hand of ['R', 'L']) {
      await page.selectOption('#handSel', hand, { force: true });
      if (hand === 'L') await page.setViewportSize({ width: 390, height: 844 });
      const result = await page.evaluate(hand => {
        const { stage, openLesson, LESSONS } = window.__tt;
        const issues = [], distances = [];
        let contacts = 0, maxGap = 0;
        // Reproduce the grip comparison with penhold selected. Measure
        // the rendered thumb pad, not just the position of its label.
        const selector = document.querySelector('#gripSel');
        const savedGrip = selector.value;
        openLesson('grip-variations');
        selector.value = 'pen';
        selector.dispatchEvent(new Event('change'));
        stage.apply(0);
        const player = stage.L;
        if (player.gripId !== 'penhold') issues.push('penhold selection failed');
        const skin = player.hand.children.find(child => child.isMesh).geometry.attributes.position;
        let pad = Infinity;
        for (let i = 0; i < skin.count; i++) {
          const x = skin.getX(i), y = skin.getY(i), z = skin.getZ(i);
          // Exclude the handle and the opposite side of the blade.
          if (x < -0.01 && y > -0.065 && z > 0 && (x / 0.077) ** 2 + (y / 0.073) ** 2 < 1)
            pad = Math.min(pad, z);
        }
        if (!(Math.abs(pad - 0.006) < 0.0015)) issues.push('thumb pad height ' + pad);
        selector.value = savedGrip;
        selector.dispatchEvent(new Event('change'));
        for (const lesson of LESSONS) {
          openLesson(lesson.id);
          for (let i = -1; i < lesson.items.length; i++) {
            if (i >= 0) document.querySelectorAll('#tab-lesson [data-item]')[i + 1].click();
            stage.playing = false;
            const { shots, events, samples } = stage.demo;
            if (lesson.id.startsWith('grip-') || lesson.id === 'ready-stance') {
              const player = stage.L;
              for (const time of [0, 1, 2]) {
                stage.apply(time);
                const shoulder = player.world('shoulder'), elbow = player.world('elbow');
                const outward = (elbow.x - shoulder.x) * (hand === 'R' ? 1 : -1);
                const tag = lesson.id + '/' + i + ' at ' + time;
                if (!(outward > 0 && shoulder.y - elbow.y > 0.20))
                  issues.push(tag + ' playing elbow crossed or raised');
                const fore = player.foreLocal.clone().applyQuaternion(player.hand.quaternion)
                  .applyQuaternion(player.racket.quaternion);
                const arm = player.J.elbow.clone().sub(player.J.wrist);
                if (!(arm.angleTo(fore) < Math.PI / 4)) issues.push(tag + ' folded wrist');
              }
            }
            if (lesson.id === 'serve-no-spin' && i === -1) {
              const player = stage.L;
              stage.apply(stage.demo.tMain);
              const angle = Math.asin(player.hitNormal().y) * 180 / Math.PI;
              if (!(Math.abs(angle - 22) < 0.1)) issues.push('incorrect no-spin serve angle');
              const arm = player.J.elbow.clone().sub(player.J.wrist);
              const fore = player.foreLocal.clone().applyQuaternion(player.hand.quaternion)
                .applyQuaternion(player.racket.quaternion);
              if (!(arm.angleTo(fore) < Math.PI / 4)) issues.push('folded serving wrist');
              const thumb = player.racket.worldToLocal(player.world('thumb'));
              const index = player.racket.worldToLocal(player.world('index'));
              if (!(thumb.z > 0 && index.z < 0)) issues.push('incorrect finger placement');
            }
            shots.forEach((shot, k) => {
              const tag = lesson.id + '/' + i + ' ' + shot.stroke;
              if (!shot._tc) return issues.push(tag + ' missing contact');
              contacts++;
              stage.apply(shot._tc);
              const player = shot.by === 'learner' ? stage.L : stage.O;
              const gap = player.world('racketCenter').addScaledVector(player.hitNormal(), 0.026).distanceTo(shot._ball);
              if (!(gap < 0.01)) issues.push(tag + ' contact gap ' + gap);
              maxGap = Math.max(maxGap, gap);
              const hits = events.filter(e => e.k === k);
              if (shot.stroke.startsWith('serve') && hits[0]?.type === 'table' && hits[0].side === shot.by) hits.shift();
              const first = hits[0];
              if (shot.outcome === 'net') {
                if (first?.type !== 'net') issues.push(tag + ' missed net');
              } else if (['wide', 'long'].includes(shot.outcome)) {
                if (first?.type !== 'floor') issues.push(tag + ' should go out');
              } else if (!shot.outcome || shot.outcome === 'good') {
                if (first?.type !== 'table' || first.side === shot.by) return issues.push(tag + ' missed table');
                const distance = first.p.distanceTo(shot._target);
                if (!(distance < 0.01)) issues.push(tag + ' target error ' + distance);
                distances.push(distance);
              }
            });
            for (const event of events) {
              if (!samples.some(s => s.t === event.t && s.p.distanceTo(event.p) < 1e-8))
                issues.push(lesson.id + ' missing impact sample');
            }
          }
        }
        return { contacts, maxGap, issues, landings: distances.length,
          meanError: distances.reduce((a, b) => a + b, 0) / distances.length,
          maxError: Math.max(...distances) };
      }, hand);
      console.log(hand, result);
      assert.ok(result.contacts > 0 && result.landings > 0);
      assert.deepEqual(result.issues, []);
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})();
