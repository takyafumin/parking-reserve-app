export const STYLE = `
*{box-sizing:border-box}
body{margin:0;font-family:system-ui,sans-serif;line-height:1.6;color:#1c2126;background:#f6f7f8}
header{background:#fff;border-bottom:1px solid #d8dde2;padding:.75rem 1rem}
header nav{display:flex;flex-wrap:wrap;gap:1rem;margin:.5rem 0}
header form{display:flex;gap:.5rem;align-items:center;justify-content:space-between;font-size:.875rem}
main{max-width:48rem;margin:0 auto;padding:1rem}
h1{font-size:1.25rem}h2{font-size:1.05rem;margin-top:2rem}
a{color:#0b57a4}
.card{background:#fff;border:1px solid #d8dde2;border-radius:.5rem;padding:.75rem;margin:.75rem 0}
.notice,.error,.warning{padding:.75rem;border-radius:.5rem}
.notice{background:#e3f4e6}.error{background:#fde8e8}.warning{background:#fff4d6}
label{display:block;margin:.5rem 0}
input,select,button{font:inherit;min-height:2.75rem;padding:.4rem .6rem;border:1px solid #9aa4ad;border-radius:.375rem;max-width:100%}
input:not([type=radio]):not([type=checkbox]),select{width:100%;background:#fff}
input[type=radio],input[type=checkbox]{min-height:auto}
button{background:#0b57a4;border-color:#0b57a4;color:#fff;cursor:pointer}
button.secondary{background:#fff;color:#0b57a4}
.actions{display:flex;flex-wrap:wrap;gap:.5rem}
.spaces{list-style:none;display:grid;grid-template-columns:repeat(auto-fill,minmax(7rem,1fr));gap:.5rem;padding:0;border:0;margin:.5rem 0}
.spaces>*{background:#fff;border:1px solid #d8dde2;border-radius:.5rem;padding:.6rem;margin:0}
.spaces .off{background:#e9ecef;color:#5c656d}
.table{overflow-x:auto}
table{border-collapse:collapse;width:100%;background:#fff}
th,td{border:1px solid #d8dde2;padding:.4rem .6rem;text-align:left;white-space:nowrap}
`;
