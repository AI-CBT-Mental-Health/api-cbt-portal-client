// @ts-check
import eslint from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    // File CommonJS/ESM `.cjs`/`.mjs` la cong cu Node chay doc lap, khong thuoc
    // app nen khong nam trong tsconfig. `scripts/**/*.ts` thi CO trong tsconfig
    // va duoc lint binh thuong. `eslint.config.js` tu tham chieu nen type-aware
    // parser khong the resolve no.
    ignores: [
      'dist/**',
      'node_modules/**',
      'coverage/**',
      'docker/**',
      'scripts/**/*.cjs',
      'scripts/**/*.mjs',
      'eslint.config.js',
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      globals: {
        ...globals.node,
      },
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // Immutability is a hard project rule (see AGENTS.md) — flag obvious mutations.
      // `no-param-reassign` cua typescript-eslint da bi go khoi plugin o v8
      // (khong con doc duoc kieu duong ghi property), nen dung ban cua ESLint core
      // va chi chan ghi property, van cho phep gan lai bien cuc bo.
      'no-param-reassign': ['error', { props: false }],
      // Explicit return types on exported functions keep the domain layer self-documenting.
      '@typescript-eslint/explicit-module-boundary-types': 'error',
      // Floating promises are a real bug class in Express handlers.
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': [
        'error',
        { checksVoidReturn: { arguments: false } },
      ],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      'no-console': ['error', { allow: ['warn', 'error'] }],
      eqeqeq: ['error', 'smart'],
      'prefer-const': 'error',
      // Tham so bat buoc cua interface Express/TypeORM khong dung lai duoc
      // (`_next`, `_embeddedPrefixes`) va bien pha de lo trong test — can giu
      // chung vi ten, danh dau bang `_` la quy uoc de doc.
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          // Catch parameter (vd `catch (_err)`) cung nen duoc phep bo qua
          // khi khong log/inspect — giong TypeScript hardcode rule.
          caughtErrorsIgnorePattern: '^_',
          // Tham so sau cung cua callback thuong duoc bo qua co chu dich
          // (`.catch(() => {})`) — khong nen doi thanh loi.
          args: 'after-used',
          ignoreRestSiblings: true,
        },
      ],
    },
  },
  {
    files: ['**/*.test.ts', 'tests/**/*.ts'],
    rules: {
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      'no-console': 'off',
    },
  },
  {
    // Cong cu CLI dung `console.log` de xuat ket qua — day la muc dich cua chung,
    // khong phai con tro khong an.
    files: ['src/database/seeds/**/*.ts', 'src/database/cli/**/*.ts', 'scripts/**/*.ts'],
    rules: {
      'no-console': 'off',
    },
  },
);
