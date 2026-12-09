export function notification(element, duration = 2500) {
  let timer;
  const clear = () => {
    clearTimeout(timer);
    element.hidden = true;
  };
  return {
    show(message, tone = 'success') {
      clearTimeout(timer);
      element.dataset.tone = tone;
      element.textContent = message;
      element.hidden = false;
      timer = setTimeout(clear, duration);
    },
    clear,
  };
}
