// Genera public/vendor/tailwind.css a partir de las clases usadas en las páginas.
// Se ejecuta con: npm run css (y automáticamente antes de crear el instalador)
module.exports = {
  content: ['./public/**/*.html'],
  theme: {
    extend: {
      // Letra un poco más grande que la de Tailwind (≈ +1 a +2 px en cada tamaño)
      // para que se lea mejor en la caja, la cocina y el admin.
      fontSize: {
        xs: ['0.8125rem', { lineHeight: '1.125rem' }],   // 13px (antes 12px)
        sm: ['0.9375rem', { lineHeight: '1.375rem' }],   // 15px (antes 14px)
        base: ['1.0625rem', { lineHeight: '1.625rem' }], // 17px (antes 16px)
        lg: ['1.1875rem', { lineHeight: '1.75rem' }],    // 19px (antes 18px)
        xl: ['1.3125rem', { lineHeight: '1.875rem' }],   // 21px (antes 20px)
        '2xl': ['1.625rem', { lineHeight: '2.125rem' }], // 26px (antes 24px)
        '3xl': ['2rem', { lineHeight: '2.375rem' }],     // 32px (antes 30px)
        '4xl': ['2.375rem', { lineHeight: '2.625rem' }]  // 38px (antes 36px)
      }
    }
  },
  plugins: []
};
