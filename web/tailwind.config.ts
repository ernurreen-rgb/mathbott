import type { Config } from "tailwindcss";
import plugin from "tailwindcss/plugin";

import { semanticColors, themedUtilityColors, themeVariables } from "./lib/theme/palette";

// Colours switch with data-theme on <html> (see lib/theme/palette.ts and lib/theme/preference.ts).
// `dark:` variants are for the few places the palette aliases cannot express.
const themeTokens = plugin(({ addBase }) => {
  addBase({
    ':root, [data-theme="light"]': { colorScheme: "light", ...themeVariables("light") },
    '[data-theme="dark"]': { colorScheme: "dark", ...themeVariables("dark") },
  });
});

const config: Config = {
  darkMode: ["selector", '[data-theme="dark"]'],
  content: [
    "./pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      ...themedUtilityColors(),
      colors: {
        ...semanticColors(),
      },
      backgroundImage: {
        'gradient-math': 'linear-gradient(180deg, rgb(var(--qm-page-from)) 0%, rgb(var(--qm-page-to)) 100%)',
      },
      animation: {
        'gradient': 'gradient 15s ease infinite',
      },
      keyframes: {
        gradient: {
          '0%, 100%': {
            'background-size': '200% 200%',
            'background-position': 'left center'
          },
          '50%': {
            'background-size': '200% 200%',
            'background-position': 'right center'
          },
        },
      },
    },
  },
  plugins: [themeTokens],
};
export default config;

