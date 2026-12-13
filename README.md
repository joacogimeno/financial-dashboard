# Financial Intelligence Suite

Dashboard for benchmarking Spanish custodian/wealth management entities (Inversis, Allfunds, CACEIS, Cecabank, Renta 4) against Banco de España (BdE) public financial data, and Inversis against the CNMV securities-firm market.

## Quarterly Update Runbook

BdE and CNMV publish on different dates, so update each one when it is ready. `python3 extract/check_new_data.py` says whether either has a quarter the dashboard does not show.

### 1. Download source files (BdE)

From the [BdE public statements portal](https://www.bde.es/), download the statement files for the new period (YYYYMM) into `../inversis-dashboard/Financial data/`:

| File code | Statement |
|-----------|-----------|
| `4701_YYYYMM.xls` | Cuenta de Resultados (P&L) |
| `2701_YYYYMM.xls` | Balance — Activo |
| `2702_YYYYMM.xls` | Balance — Pasivo |
| `2703_YYYYMM.xls` | Balance — Patrimonio Neto |
| `4702_YYYYMM.xls` | Ingresos y gastos reconocidos (OCI) |
| `6794_YYYY12.xls`, `7701_YYYY12.xls` | December only: changes in equity, cash flow |

Keep the `202109` files: they are only there to turn the full-year 2021 figures into a real fourth quarter.

### 2. Run extraction

```bash
cd extract
python extract_bde.py
```

Review the output for:
- `RECON WARN` lines — quarterly sums that diverge from annual by >€1M
- `ValueError` — unexpected column layout in a source file (template may have changed)
- Entity coverage — all 5 entities should appear in the final summary table

### 2b. CNMV securities firms

```bash
python3 extract/fetch_cnmv.py     # downloads every quarter newer than the local cache
python3 extract/extract_cnmv.py   # rebuilds esi_annual.json and esi_quarterly.json
```

No period is typed in: both scripts work from what CNMV publishes and what is in the cache. Market totals come from the newest release that states them, because CNMV restates past figures.

### 3. Validate output

```bash
# Quick sanity check: Inversis 2024 C/I should be ~70-75%
python -c "import json; d=json.load(open('src/data/annual.json')); print(d['data']['2024']['Inversis']['cost_to_income_pct'])"
```

### 4. Update macro context

If the rate environment has changed, update `MACRO_CONTEXT` in `src/lib/commentary.ts`:

```ts
const MACRO_CONTEXT = {
  asOf: "YYYY-QN",            // current quarter
  rateEnvironment: "cutting", // "cutting" | "hiking" | "neutral"
};
```

Also add the new quarter's average ECB deposit rate to `ECB_DFR_AVG` in `src/lib/quarterlyCommentary.ts`, which decides whether the Quarterly tab describes rates as rising or falling.

### 5. Build and review

```bash
npm run build
npm run preview
```

Spot-check: Executive Summary KPI cards, Quarterly tab trends, P&L Waterfall for Inversis.

### 6. Quality gates

```bash
npm run lint        # must pass with 0 errors
npm test            # must pass
npx tsc --noEmit -p tsconfig.app.json  # must pass
```

---

## Development

```bash
npm install
npm run dev   # starts on http://localhost:5174
```

---

<!-- Original Vite template notes below -->
# React + TypeScript + Vite (template notes)

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Babel](https://babeljs.io/) (or [oxc](https://oxc.rs) when used in [rolldown-vite](https://vite.dev/guide/rolldown)) for Fast Refresh
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/) for Fast Refresh

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend updating the configuration to enable type-aware lint rules:

```js
export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...

      // Remove tseslint.configs.recommended and replace with this
      tseslint.configs.recommendedTypeChecked,
      // Alternatively, use this for stricter rules
      tseslint.configs.strictTypeChecked,
      // Optionally, add this for stylistic rules
      tseslint.configs.stylisticTypeChecked,

      // Other configs...
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])
```

You can also install [eslint-plugin-react-x](https://github.com/Rel1cx/eslint-react/tree/main/packages/plugins/eslint-plugin-react-x) and [eslint-plugin-react-dom](https://github.com/Rel1cx/eslint-react/tree/main/packages/plugins/eslint-plugin-react-dom) for React-specific lint rules:

```js
// eslint.config.js
import reactX from 'eslint-plugin-react-x'
import reactDom from 'eslint-plugin-react-dom'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...
      // Enable lint rules for React
      reactX.configs['recommended-typescript'],
      // Enable lint rules for React DOM
      reactDom.configs.recommended,
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])
```
