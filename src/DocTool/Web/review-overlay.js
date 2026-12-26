(() => {
  if (parent === window) return;
  const style = document.createElement('style');
  style.textContent = `
    body.author-view :is(.sidebar,.mobile-bar,.sidebar-scrim) {display:none!important}
    body.author-view .main {margin:0;padding-top:0}
    body.author-view .content {padding-inline:46px 24px}
    .review-marker {position:absolute;z-index:20;display:flex;flex-direction:column;gap:3px}
    .review-marker button {font:600 13px system-ui;cursor:pointer;color:white;background:#08766a;border:2px solid white;border-radius:50%;width:27px;height:27px;padding:0;box-shadow:0 1px 5px #14353240}
    .review-marker button:hover,.review-marker button:focus-visible {background:#a14d0c}
  `;
  document.head.append(style);
  const groups = new Map();
  function place() {
    for (const [target, marker] of groups) {
      const box = target.getBoundingClientRect();
      marker.style.left = `${Math.max(3, box.left + scrollX - 34)}px`;
      marker.style.top = `${Math.max(0, box.top + scrollY)}px`;
    }
  }
  new ResizeObserver(place).observe(document.body);
  addEventListener('resize', place);
  addEventListener('message', event => {
    if (event.source !== parent || event.data?.type !== 'review-context') return;
    const {reading, questions} = event.data;
    document.body.classList.toggle('author-view', !reading);
    for (const marker of groups.values()) marker.remove();
    groups.clear();
    if (reading || !Array.isArray(questions)) return;
    questions.forEach(({id, chapter, target}, index) => {
      const element = document.getElementById(target) || document.getElementById(chapter);
      if (!element) return;
      if (!groups.has(element)) {
        const marker = document.createElement('div');
        marker.className = 'review-marker';
        document.body.append(marker);
        groups.set(element, marker);
      }
      const button = document.createElement('button');
      button.textContent = String(index + 1);
      button.title = `查看待确认问题 ${index + 1}`;
      button.onclick = () => parent.postMessage({type:'question', id}, '*');
      groups.get(element).append(button);
    });
    place();
  });
})();
