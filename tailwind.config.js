/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        amiri: ['Alkhoyool Arabic', 'serif'],
      },
      colors: {
        copper: {
          DEFAULT: '#4C3C70',
          50: '#FDFAF5',
          100: '#E3CCB8',
          200: '#E3CCB8',
          300: '#C2A285',
          400: '#4C3C70',
          500: '#3A2D57',
          600: '#4C3C70',
        },
        charcoal: {
          DEFAULT: '#4A4E54',
          700: '#3A3D42',
          800: '#2D2F33',
          900: '#1F2124',
        },
        cream: {
          DEFAULT: '#FDFAF5',
          light: '#FDFAF5',
          50: '#FBF8F3',
          100: '#FDFAF5',
          200: '#EDE1CF',
        },
        sand: {
          DEFAULT: '#E3CCB8',
          light: '#E5D5BD',
          dark: '#C0A67E',
        },
        terracotta: {
          DEFAULT: '#3A2D57',
          light: '#A66B53',
        },
        chocolate: {
          DEFAULT: '#4C3C70',
          light: '#9680CD',
        },
        gold: {
          DEFAULT: '#C2A285',
          light: '#D4B680',
        },
      },
    },
  },
  plugins: [],
};
