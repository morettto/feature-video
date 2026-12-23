#!/usr/bin/env node
/**
 * Clínica fictícia, usada para testar a skill em telas parecidas com as de um sistema corporativo:
 * menu lateral com grupos, listagem com filtro e paginação, cadastro com painéis no fim da página, menu de ações,
 * modal de confirmação, processamento lento, aviso de sucesso, confirm() nativo, campo condicional, nova aba,
 * iframe e um painel que nunca para de se mexer. Todos os dados são inventados. Sem dependências.
 *
 *   node server.mjs [--port 4410] [--lento 1]      lento multiplica o tempo de resposta do servidor
 */
import http from "node:http";

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
};
const PORT = Number(arg("port", process.env.PORT ?? 4410));
const SLOW = Number(arg("lento", process.env.LENTO ?? 1));

/* ------------------------------ dados ------------------------------ */

const seed = () => {
  const operadoras = [
    { id: 12, nome: "Alfa Saúde" },
    { id: 15, nome: "Beta Vida" },
    { id: 21, nome: "Vale Sul Saúde" },
    { id: 27, nome: "Serra Clara" },
  ];
  const linha = (exame, unidade, turno, valor) => ({ exame, unidade, turno, valor });
  const tabelas = [
    { id: 214, nome: "Particular Centro", tipo: "Particular", situacao: "Ativa", operadoras: [], linhas: [linha("Ultrassom", "Centro", "Todos", 380), linha("Ultrassom", "Norte", "Todos", 420)] },
    { id: 215, nome: "Operadoras Centro", tipo: "Por operadora", situacao: "Ativa", operadoras: [12, 15], linhas: [linha("Ultrassom", "Centro", "Todos", 240), linha("Ultrassom", "Sul", "Manhã", 290)] },
    { id: 216, nome: "Operadoras Manhã", tipo: "Por operadora", situacao: "Ativa", operadoras: [], linhas: [linha("Ultrassom", "Centro", "Manhã", 310)] },
    { id: 217, nome: "Operadoras Tarde", tipo: "Por operadora", situacao: "Inativa", operadoras: [21], linhas: [linha("Ultrassom", "Norte", "Tarde", 1480.5)] },
  ];
  const cidades = ["Blumenau", "Chapecó", "Itajaí", "Joaçaba", "Criciúma", "Tubarão", "Rio do Sul", "Videira"];
  for (let i = 0; i < 39; i++) {
    const id = 175 + i;
    if (id < 214) tabelas.push({ id, nome: `Particular ${cidades[i % 8]} ${1 + (i >> 3)}`, tipo: "Particular", situacao: i % 5 ? "Ativa" : "Inativa", operadoras: [], linhas: [linha("Ultrassom", cidades[i % 8], "Todos", 120 + i * 7)] });
  }
  const consultas = [
    { id: 48217, paciente: "Marcos Vieira", operadora: 12, turno: "Manhã", exame: "Ultrassom", unidade: "Centro", data: "18/02/2026", valor: 0, tabela: null },
    { id: 48230, paciente: "Joana Prado", operadora: null, turno: "Manhã", exame: "Ultrassom", unidade: "Centro", data: "19/02/2026", valor: 0, tabela: null },
    { id: 48244, paciente: "Rui Camargo", operadora: 15, turno: "Tarde", exame: "Ultrassom", unidade: "Norte", data: "21/02/2026", valor: 0, tabela: null },
  ];
  return { operadoras, tabelas, consultas, parametros: { tabelaPorOperadora: true }, pacientes: [] };
};
let db = seed();
const operadora = (id) => db.operadoras.find((e) => e.id === id);
const brl = (n) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }).replace(/\u00a0/g, " ");
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** Regra da feature: a tabela da operadora de saúde vence a particular quando cobre o exame e o turno da consulta. */
function calcular(v) {
  const cobre = (t) => t.situacao === "Ativa" && t.linhas.find((l) => l.exame === v.exame && l.unidade === v.unidade && [v.turno, "Todos"].includes(l.turno));
  const daOperadora = db.parametros.tabelaPorOperadora && v.operadora ? db.tabelas.find((t) => t.operadoras.includes(v.operadora) && cobre(t)) : null;
  const t = daOperadora ?? db.tabelas.find((x) => x.tipo === "Particular" && cobre(x));
  v.tabela = t?.id ?? null;
  v.valor = t ? cobre(t).valor : 0;
}

/* ------------------------------ telas ------------------------------ */

const MENU = [
  ["Cadastros", [["Operadoras de saúde", "/operadoras"], ["Pacientes", "/pacientes/novo"], ["Tabelas de preços", "/tabelas"]]],
  ["Operação", [["Consultas", "/consultas"], ["Cálculo de cobrança", "/calculo"]]],
  ["Configurações", [["Parâmetros", "/parametros"], ["Manual do sistema", "/manual"]]],
];

const CSS = `
*{box-sizing:border-box}body{margin:0;font:14px/1.45 "Segoe UI",Roboto,Arial,sans-serif;color:#22303c;background:#eef1f5}
a{color:#0b6aa8;text-decoration:none}header{height:52px;background:#0d5f8f;color:#fff;display:flex;align-items:center;gap:26px;padding:0 20px;position:fixed;inset:0 0 auto 0;z-index:20}
header b{font-size:17px;letter-spacing:.3px;width:196px}header .u{margin-left:auto;font-size:13px;opacity:.9}
nav{position:fixed;top:52px;bottom:0;left:0;width:228px;background:#1f2d3a;color:#c9d4de;overflow:auto;padding-top:8px}
nav button{all:unset;display:flex;justify-content:space-between;width:100%;padding:11px 18px;cursor:pointer;font-weight:600}nav button:hover{background:#2a3b4b}
nav button::after{content:"‹";transition:transform .2s}nav .on button::after{transform:rotate(-90deg)}
nav ul{list-style:none;margin:0;padding:0;max-height:0;overflow:hidden;transition:max-height .25s ease;background:#18232e}nav .on ul{max-height:200px}
nav li a{display:block;padding:9px 18px 9px 32px;color:#c9d4de}nav li a:hover,nav li a.sel{background:#0d5f8f;color:#fff}
main{margin:52px 0 0 228px;padding:20px 24px 60px}h1{font-size:22px;font-weight:600;margin:0 0 14px}
.card{background:#fff;border:1px solid #d7dee6;border-radius:4px;margin-bottom:18px}.card>h2{font-size:15px;margin:0;padding:12px 16px;border-bottom:1px solid #e4e9ef}.card>div{padding:16px}
.row{display:flex;gap:14px;align-items:flex-end;flex-wrap:wrap}label{display:block;font-size:12px;font-weight:600;color:#5a6875;margin-bottom:4px}
input,select,textarea{font:inherit;padding:7px 10px;border:1px solid #bcc7d2;border-radius:3px;background:#fff;min-width:170px}input:focus,select:focus,textarea:focus{outline:2px solid #7fb8dd;border-color:#0d5f8f}input[type=checkbox]{min-width:0;width:17px;height:17px}
.btn{font:inherit;font-weight:600;padding:8px 16px;border:1px solid #0d5f8f;background:#0d5f8f;color:#fff;border-radius:3px;cursor:pointer}.btn:hover{background:#0a4d75}.btn.sec{background:#fff;color:#0d5f8f}.btn[disabled]{opacity:.6;cursor:default}
table{width:100%;border-collapse:collapse}th{background:#0d5f8f;color:#fff;text-align:left;padding:9px 12px;font-size:13px}td{padding:9px 12px;border-bottom:1px solid #e4e9ef}tbody tr:hover{background:#f3f8fc}
.pag{display:flex;gap:6px;justify-content:flex-end;padding-top:14px}.pag a{padding:5px 11px;border:1px solid #bcc7d2;border-radius:3px}.pag a.sel{background:#0d5f8f;color:#fff}
.tag{display:inline-block;padding:2px 9px;border-radius:10px;font-size:12px;font-weight:600;background:#dff3e4;color:#1c6b34}.tag.off{background:#f0e1e1;color:#8c2f2f}
.veu{position:fixed;inset:0;background:rgba(10,20,30,.55);z-index:50;display:flex;justify-content:center;align-items:flex-start;padding-top:70px;animation:some .2s}@keyframes some{from{opacity:0}}
.modal{background:#fff;border-radius:5px;width:560px;animation:desce .22s ease-out}@keyframes desce{from{transform:translateY(-24px)}}.modal h2{margin:0;padding:14px 18px;font-size:17px;border-bottom:1px solid #e4e9ef}.modal>div{padding:18px}.modal footer{padding:0 18px 18px;text-align:right}
.alerta{background:#fff4dc;border:1px solid #edcf8b;color:#6b4b06;border-radius:4px;padding:12px 14px}.erro{color:#b3261e;font-size:12.5px;font-weight:600;margin-top:4px}
.ok{text-align:center;width:380px;margin-top:60px}.ok i{display:inline-flex;width:62px;height:62px;border:3px solid #6fbf87;border-radius:50%;color:#3c9d5a;font:32px/1 Arial;align-items:center;justify-content:center;margin:22px 0 4px}
.gira{display:inline-block;width:14px;height:14px;border:2px solid rgba(255,255,255,.5);border-top-color:#fff;border-radius:50%;animation:gira .8s linear infinite;vertical-align:-2px;margin-right:7px}@keyframes gira{to{transform:rotate(360deg)}}
.menuacao{position:relative;display:inline-block}.menuacao ul{position:absolute;right:0;top:34px;z-index:10;background:#fff;border:1px solid #cfd8e1;border-radius:4px;box-shadow:0 6px 18px rgba(0,0,0,.18);list-style:none;margin:0;padding:6px 0;width:230px}.menuacao li button{all:unset;display:block;width:100%;padding:9px 16px;box-sizing:border-box;cursor:pointer}.menuacao li button:hover{background:#e9f2f9}
.toast{position:fixed;right:22px;top:66px;background:#1c6b34;color:#fff;padding:12px 18px;border-radius:4px;z-index:60;animation:some .2s}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:16px}.kpi{background:#fff;border:1px solid #d7dee6;border-radius:4px;padding:16px}.kpi b{display:block;font-size:26px}.vivo{height:120px;background:#0f1d29;border-radius:4px;position:relative;overflow:hidden}.vivo i{position:absolute;top:54px;width:12px;height:12px;border-radius:50%;background:#53d18c;animation:anda 3s linear infinite}@keyframes anda{from{left:-3%}to{left:103%}}
.switch{display:flex;align-items:center;gap:12px}.switch button{width:48px;height:26px;border-radius:13px;border:0;background:#aab5c0;position:relative;cursor:pointer;transition:background .2s}.switch button[aria-checked=true]{background:#2a9d5c}.switch button::after{content:"";position:absolute;width:20px;height:20px;border-radius:50%;background:#fff;top:3px;left:3px;transition:left .2s}.switch button[aria-checked=true]::after{left:25px}
.rolagem{max-height:190px;overflow:auto;border:1px solid #d7dee6}`;

const JS = `
document.querySelectorAll("nav section button").forEach(b=>b.onclick=()=>b.parentElement.classList.toggle("on"));
const api=(u,b)=>fetch(u,{method:b?"POST":"GET",headers:{"content-type":"application/json"},body:b&&JSON.stringify(b)}).then(r=>r.json());
const h=(s)=>{const t=document.createElement("template");t.innerHTML=s.trim();return t.content.firstElementChild};
function sucesso(txt,fim){const v=h('<div class="veu"><div class="modal ok" role="dialog" aria-label="Sucesso"><i>✓</i><h2 style="border:0">Sucesso!</h2><div style="padding:0 18px 18px">'+txt+'</div><footer style="text-align:center"><button class="btn">OK</button></footer></div></div>');document.body.append(v);v.querySelector("button").onclick=()=>{v.remove();fim&&fim()}}
function toast(t){const e=h('<div class="toast" role="status">'+t+'</div>');document.body.append(e);setTimeout(()=>e.remove(),6000)}`;

function pagina(titulo, corpo, rota, js = "") {
  const menu = MENU.map(([g, itens]) => `<section class="${itens.some(([, u]) => u === rota) ? "on" : ""}"><button>${g}</button><ul>${itens.map(([n, u]) => `<li><a class="${u === rota ? "sel" : ""}" href="${u}">${n}</a></li>`).join("")}</ul></section>`).join("");
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${titulo} · Clínica Aurora</title><style>${CSS}</style></head><body>
<header><b>CLÍNICA AURORA</b><span>Gestão de consultas</span><span class="u">Ana Teste · Matriz</span></header><nav aria-label="Menu principal">${menu}</nav><main><h1>${titulo}</h1>${corpo}</main><script>${JS}\n${js}</script></body></html>`;
}

const home = () =>
  pagina("Início", `<div class="kpis"><div class="kpi">Consultas abertas<b>${db.consultas.length}</b></div><div class="kpi">Tabelas ativas<b>${db.tabelas.filter((t) => t.situacao === "Ativa").length}</b></div><div class="kpi">Operadoras<b>${db.operadoras.length}</b></div><div class="kpi">Pendências<b>0</b></div></div>
<div class="card" style="margin-top:18px"><h2>Movimento agora</h2><div><div class="vivo"><i></i><i style="animation-delay:1.1s;top:30px"></i><i style="animation-delay:2s;top:82px"></i></div></div></div>`, "/", `setInterval(()=>fetch("/api/ping"),1500)`);

function tabelas(q) {
  const cod = (q.get("codigo") ?? "").trim();
  const sit = q.get("situacao") ?? "";
  const pag = Math.max(1, Number(q.get("pagina") ?? 1));
  const lista = db.tabelas.filter((t) => (!cod || String(t.id) === cod) && (!sit || t.situacao === sit)).sort((a, b) => a.id - b.id);
  const total = Math.max(1, Math.ceil(lista.length / 10));
  const linhas = lista.slice((pag - 1) * 10, pag * 10).map((t) => `<tr><td>${t.id}</td><td>${esc(t.nome)}</td><td>${t.tipo}</td><td>${t.operadoras.map((e) => operadora(e).nome).join(", ") || "Nenhuma"}</td><td><span class="tag ${t.situacao === "Ativa" ? "" : "off"}">${t.situacao}</span></td><td><a href="/tabelas/${t.id}" aria-label="Editar tabela ${t.id}">Editar</a></td></tr>`).join("");
  const link = (p) => `/tabelas?codigo=${encodeURIComponent(cod)}&situacao=${sit}&pagina=${p}`;
  return pagina("Tabelas de preços", `<div class="card"><h2>Filtros</h2><div><form class="row"><div><label for="codigo">Código</label><input id="codigo" name="codigo" value="${esc(cod)}"></div><div><label for="situacao">Situação</label><select id="situacao" name="situacao">${["", "Ativa", "Inativa"].map((s) => `<option value="${s}" ${s === sit ? "selected" : ""}>${s || "Todas"}</option>`).join("")}</select></div><button class="btn">Filtrar</button></form></div></div>
<div class="card"><h2>${lista.length} ${lista.length === 1 ? "tabela encontrada" : "tabelas encontradas"}</h2><div><table><thead><tr><th>Código</th><th>Nome</th><th>Tipo</th><th>Operadoras vinculadas</th><th>Situação</th><th>Ações</th></tr></thead><tbody>${linhas || `<tr><td colspan="6">Nenhum registro encontrado</td></tr>`}</tbody></table>
<div class="pag">${Array.from({ length: total }, (_, i) => `<a class="${i + 1 === pag ? "sel" : ""}" href="${link(i + 1)}">${i + 1}</a>`).join("")}</div></div></div>`, "/tabelas");
}

function tabela(id) {
  const t = db.tabelas.find((x) => x.id === id);
  if (!t) return null;
  const livres = db.operadoras.filter((e) => !t.operadoras.includes(e.id));
  return pagina(`Tabela ${t.id}: ${t.nome}`, `<div class="card"><h2>Dados gerais</h2><div class="row"><div><label for="nome">Nome</label><input id="nome" value="${esc(t.nome)}"></div><div><label>Tipo</label><input value="${t.tipo}" readonly></div><div><label>Situação</label><input value="${t.situacao}" readonly></div></div></div>
<div class="card" id="linhas"><h2>Linhas de valor</h2><div><table><thead><tr><th>Exame</th><th>Unidade</th><th>Turno</th><th>Valor</th><th>Ações</th></tr></thead><tbody>${t.linhas.map((l, i) => `<tr><td>${l.exame}</td><td>${l.unidade}</td><td>${l.turno}</td><td>${brl(l.valor)}</td><td><button class="btn sec" data-i="${i}" aria-label="Excluir linha da unidade ${l.unidade}">Excluir</button></td></tr>`).join("") || `<tr><td colspan="5">Nenhuma linha cadastrada</td></tr>`}</tbody></table></div></div>
<div class="card"><h2>Histórico de alterações</h2><div><div class="rolagem"><table><tbody>${Array.from({ length: 14 }, (_, i) => `<tr><td>${String(28 - i).padStart(2, "0")}/01/2026</td><td>Revisão ${14 - i}</td><td>Ana Teste</td></tr>`).join("")}</tbody></table></div></div></div>
<div class="card" id="operadoras"><h2>Operadoras vinculadas</h2><div><div class="row" style="margin-bottom:14px"><div><label for="nova">Operadora de saúde</label><select id="nova"><option value="">Selecione</option>${livres.map((e) => `<option value="${e.id}">${e.nome}</option>`).join("")}</select></div><button class="btn" id="vincular">Vincular</button></div>
<table><thead><tr><th>Código</th><th>Operadora</th><th>Ações</th></tr></thead><tbody>${t.operadoras.map((e) => `<tr><td>${e}</td><td>${operadora(e).nome}</td><td><button class="btn sec" data-e="${e}" aria-label="Desvincular ${operadora(e).nome}">Desvincular</button></td></tr>`).join("") || `<tr><td colspan="3">Não há operadoras vinculadas</td></tr>`}</tbody></table></div></div>`, "/tabelas", `
document.querySelectorAll("[data-i]").forEach(b=>b.onclick=async()=>{if(!confirm("Excluir a linha selecionada?"))return;await api("/api/tabelas/${t.id}/linhas",{excluir:+b.dataset.i});location.reload()});
document.querySelectorAll("[data-e]").forEach(b=>b.onclick=async()=>{await api("/api/tabelas/${t.id}/operadoras",{remover:+b.dataset.e});location.reload()});
document.getElementById("vincular").onclick=async()=>{const v=document.getElementById("nova").value;if(!v)return;await api("/api/tabelas/${t.id}/operadoras",{incluir:+v});sessionStorage.aviso="Operadora vinculada com sucesso";location.reload()};
if(sessionStorage.aviso){toast(sessionStorage.aviso);delete sessionStorage.aviso}`);
}

const calculo = () =>
  pagina("Cálculo de cobrança", `<div class="card"><h2>Filtros</h2><div class="row"><div><label for="consulta">Consulta</label><input id="consulta"></div><button class="btn" id="buscar">Buscar</button></div></div>
<div class="card"><h2 style="display:flex;justify-content:space-between;align-items:center">Resultado<span class="menuacao"><button class="btn sec" id="acoes" aria-haspopup="menu">Ações ▾</button></span></h2><div><table><thead><tr><th></th><th>Consulta</th><th>Paciente</th><th>Operadora</th><th>Turno</th><th>Exame</th><th>Tabela usada</th><th>Valor</th></tr></thead><tbody id="res"><tr><td colspan="8">Informe o número da consulta e clique em Buscar</td></tr></tbody></table></div></div>`, "/calculo", `
const res=document.getElementById("res");let atual=null;
const pinta=(vs)=>{res.innerHTML=vs.map(v=>'<tr><td><input type="checkbox" aria-label="Selecionar consulta '+v.id+'"></td><td>'+v.id+'</td><td>'+v.paciente+'</td><td>'+(v.operadora||"Sem operadora")+'</td><td>'+v.turno+'</td><td>'+v.exame+'</td><td>'+(v.tabela?"Tabela "+v.tabela:"Não calculada")+'</td><td><b>'+v.valor+'</b></td></tr>').join("")||'<tr><td colspan="8">Nenhuma consulta encontrada</td></tr>'};
const busca=async()=>{atual=document.getElementById("consulta").value.trim();res.innerHTML='<tr><td colspan="8">Carregando...</td></tr>';pinta(await api("/api/consultas?id="+atual))};
document.getElementById("buscar").onclick=busca;document.getElementById("consulta").onkeydown=e=>{if(e.key==="Enter")busca()};
document.getElementById("acoes").onclick=(e)=>{const m=e.target.parentElement;const u=m.querySelector("ul");if(u)return u.remove();const l=h('<ul role="menu"><li><button role="menuitem">Calcular cobrança</button></li><li><button role="menuitem">Exportar planilha</button></li></ul>');m.append(l);l.querySelectorAll("button")[0].onclick=()=>{l.remove();confirma()};l.querySelectorAll("button")[1].onclick=()=>{l.remove();window.open("/exportacao","_blank")}};
function confirma(){const v=h('<div class="veu"><div class="modal" role="dialog" aria-label="Calcular cobrança"><h2>Calcular cobrança</h2><div><div class="alerta"><b>Atenção</b><br>O cálculo substitui os valores já definidos para a consulta '+atual+'.</div></div><footer><button class="btn sec">Cancelar</button> <button class="btn">Calcular</button></footer></div></div>');document.body.append(v);const [c,k]=v.querySelectorAll("footer button");c.onclick=()=>v.remove();
k.onclick=async()=>{k.disabled=c.disabled=true;k.innerHTML='<span class="gira"></span>Processando';await api("/api/calcular",{id:+atual});v.remove();sucesso("Consulta calculada com sucesso.",busca)}}`);

const consultas = () => pagina("Consultas", `<div class="card"><h2>${db.consultas.length} consultas encontradas</h2><div><table><thead><tr><th>Consulta</th><th>Data</th><th>Paciente</th><th>Operadora</th><th>Exame</th><th>Tabela usada</th><th>Valor</th></tr></thead><tbody>${db.consultas.map((v) => `<tr><td>${v.id}</td><td>${v.data}</td><td>${v.paciente}</td><td>${v.operadora ? operadora(v.operadora).nome : "Sem operadora"}</td><td>${v.exame}, ${v.unidade}</td><td>${v.tabela ? `Tabela ${v.tabela}` : "Não calculada"}</td><td>${brl(v.valor)}</td></tr>`).join("")}</tbody></table></div></div>`, "/consultas");

const parametros = () => pagina("Parâmetros", `<div class="card"><h2>Cobrança</h2><div class="switch"><button role="switch" aria-checked="${db.parametros.tabelaPorOperadora}" aria-label="Usar tabela por operadora de saúde" id="chave"></button><span>Usar tabela por operadora de saúde</span><b id="estado">${db.parametros.tabelaPorOperadora ? "Ligado" : "Desligado"}</b></div></div>`, "/parametros", `
chave.onclick=async()=>{const on=chave.getAttribute("aria-checked")!=="true";await api("/api/parametros",{tabelaPorOperadora:on});chave.setAttribute("aria-checked",on);estado.textContent=on?"Ligado":"Desligado";toast("Parâmetro salvo")}`);

const paciente = () => pagina("Novo paciente", `<div class="card"><h2>Dados do paciente</h2><div><form id="f" novalidate><div class="row"><div><label for="nome">Nome completo</label><input id="nome"><div class="erro" id="e-nome"></div></div><div><label for="cpf">CPF</label><input id="cpf" maxlength="14"><div class="erro" id="e-cpf"></div></div><div><label for="nasc">Nascimento</label><input id="nasc" type="date"></div></div>
<div class="row" style="margin-top:14px"><div><label for="pagamento">Pagamento</label><select id="pagamento"><option>Particular</option><option>Convênio</option></select></div><div id="cx" hidden><label for="emp">Operadora de saúde</label><select id="emp"><option value="">Selecione</option>${db.operadoras.map((e) => `<option>${e.nome}</option>`).join("")}</select></div></div><div style="margin-top:18px"><button class="btn">Salvar paciente</button></div></form></div></div>`, "/pacientes/novo", `
cpf.oninput=()=>{const d=cpf.value.replace(/\\D/g,"").slice(0,11);cpf.value=d.replace(/(\\d{3})(\\d)/,"$1.$2").replace(/(\\d{3})(\\d)/,"$1.$2").replace(/(\\d{3})(\\d{1,2})$/,"$1-$2")};
pagamento.onchange=()=>{cx.hidden=pagamento.value!=="Convênio"};
const nome=document.getElementById("nome");
f.onsubmit=async(e)=>{e.preventDefault();const en=nome.value?"":"Informe o nome do paciente",ec=cpf.value.length===14?"":"CPF obrigatório";document.getElementById("e-nome").textContent=en;document.getElementById("e-cpf").textContent=ec;if(en||ec)return;await api("/api/pacientes",{nome:nome.value,cpf:cpf.value});sucesso("Paciente "+nome.value+" cadastrado com sucesso.",()=>f.reset())}`);

const operadoras = () => pagina("Operadoras de saúde", `<div class="card"><h2>${db.operadoras.length} operadoras encontradas</h2><div><table><thead><tr><th>Código</th><th>Operadora</th><th>Tabelas vinculadas</th></tr></thead><tbody>${db.operadoras.map((e) => `<tr><td>${e.id}</td><td>${e.nome}</td><td>${db.tabelas.filter((t) => t.operadoras.includes(e.id)).map((t) => t.id).join(", ") || "Nenhuma"}</td></tr>`).join("")}</tbody></table></div></div>`, "/operadoras");
const manual = () => pagina("Manual do sistema", `<div class="card"><h2>Ajuda</h2><div><iframe title="Manual" src="/manual-conteudo" style="width:100%;height:420px;border:0"></iframe></div></div>`, "/manual");

/* ------------------------------ servidor ------------------------------ */

const wait = (ms) => new Promise((r) => setTimeout(r, ms * SLOW));
const body = (req) => new Promise((r) => { let s = ""; req.on("data", (d) => (s += d)); req.on("end", () => r(s ? JSON.parse(s) : {})); });

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  const html = (s, code = 200) => { res.writeHead(code, { "content-type": "text/html; charset=utf-8" }); res.end(s); };
  const json = (o) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
  try {
    if (p === "/api/ping") return json({ ok: true });
    if (p === "/api/reset") { db = seed(); return json({ ok: true }); }
    if (p === "/api/consultas") {
      await wait(350);
      return json(db.consultas.filter((v) => String(v.id) === url.searchParams.get("id")).map((v) => ({ ...v, operadora: v.operadora && operadora(v.operadora).nome, exame: `${v.exame}, ${v.unidade}`, valor: brl(v.valor) })));
    }
    if (req.method === "POST") {
      const b = await body(req);
      const t = db.tabelas.find((x) => x.id === Number(p.split("/")[3]));
      if (p === "/api/calcular") { await wait(2600); calcular(db.consultas.find((v) => v.id === b.id)); return json({ ok: true }); }
      if (p === "/api/parametros") { await wait(250); Object.assign(db.parametros, b); return json({ ok: true }); }
      if (p === "/api/pacientes") { await wait(700); db.pacientes.push(b); return json({ ok: true }); }
      if (p.endsWith("/linhas")) { await wait(300); t.linhas.splice(b.excluir, 1); return json({ ok: true }); }
      if (p.endsWith("/operadoras")) { await wait(300); t.operadoras = b.incluir ? [...t.operadoras, b.incluir] : t.operadoras.filter((e) => e !== b.remover); return json({ ok: true }); }
    }
    await wait(p.startsWith("/api") ? 0 : 160);
    if (p === "/") return html(home());
    if (p === "/tabelas") return html(tabelas(url.searchParams));
    if (/^\/tabelas\/\d+$/.test(p)) { const s = tabela(Number(p.split("/")[2])); if (s) return html(s); }
    if (p === "/calculo") return html(calculo());
    if (p === "/consultas") return html(consultas());
    if (p === "/parametros") return html(parametros());
    if (p === "/pacientes/novo") return html(paciente());
    if (p === "/operadoras") return html(operadoras());
    if (p === "/manual") return html(manual());
    if (p === "/manual-conteudo") return html(`<!doctype html><meta charset="utf-8"><body style="font:15px/1.6 Segoe UI,Arial"><h2>Como funciona a cobrança</h2><p>A tabela da operadora de saúde tem prioridade sobre a particular.</p></body>`);
    if (p === "/exportacao") return html(pagina("Exportação de consultas", `<div class="card"><h2>Planilha gerada</h2><div>Arquivo com ${db.consultas.length} consultas pronto para baixar.</div></div>`, "/calculo"));
    html(pagina("Página não encontrada", "Confira o endereço.", ""), 404);
  } catch (e) {
    res.writeHead(500);
    res.end(String(e?.stack ?? e));
  }
});
server.listen(PORT, () => console.log(`Clínica Aurora em http://localhost:${PORT}`));
