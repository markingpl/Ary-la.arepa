// Genera public/vendor/tailwind.css a partir de las clases usadas en las páginas.
// Se ejecuta con: npm run css (y automáticamente antes de crear el instalador)
module.exports = {
  content: ['./public/**/*.html'],
  theme: { extend: {} },
  plugins: []
};
