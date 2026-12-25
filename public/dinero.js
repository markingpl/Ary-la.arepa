// dinero.js - Leer y escribir valores en pesos igual en todas las pantallas
//
// En Colombia se escribe 50.000, pero para el navegador el punto es decimal y eso es 50.
// leerMonto entiende 50000, 50.000, $ 50.000 y 1.500.000.
// Los campos con data-dinero muestran los puntos de miles mientras se escribe.
(function () {
  window.leerMonto = v => typeof v === 'number'
    ? Math.max(0, Math.round(v) || 0)
    : Number(String(v == null ? '' : v).replace(/\D/g, '')) || 0;
  window.escribirMonto = v => (Math.round(Number(v)) || 0).toLocaleString('es-CO');

  document.addEventListener('input', e => {
    const el = e.target;
    if (!el || !el.matches || !el.matches('input[data-dinero]')) return;
    const n = window.leerMonto(el.value);
    // Conservar el cursor donde iba, contando los dígitos que quedan a su derecha
    const derecha = el.value.slice(el.selectionEnd).replace(/\D/g, '').length;
    el.value = n ? n.toLocaleString('es-CO') : (/\d/.test(el.value) ? '0' : '');
    let pos = el.value.length;
    for (let d = 0; pos > 0 && d < derecha; pos--) if (/\d/.test(el.value[pos - 1])) d++;
    try { el.setSelectionRange(pos, pos); } catch (err) {}
  }, true); // antes que los oninput de cada campo
})();
