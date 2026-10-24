// Объявления для сред без типов браузера и для текстовых ресурсов сборки.

/* eslint-disable @typescript-eslint/no-explicit-any */
declare const chrome: any;
declare const browser: any;

declare module '*.dat' {
  const text: string;
  export default text;
}
