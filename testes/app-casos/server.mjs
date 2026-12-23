/**
 * App de teste com o que costuma quebrar uma gravação: janela nativa do navegador, aba nova, download, upload, iframe,
 * shadow DOM, login com cookie e sessionStorage, máscara de campo, tabela mais larga que a tela, processo demorado,
 * aviso que some sozinho, menu que abre com o mouse em cima, menu em grupos com nomes repetidos, estado que dura um
 * instante, animação que nunca para, página que carrega tarde.
 */
import http from "node:http";

const PORT = Number(process.env.PORT || 4420);
let state;
const reset = () => (state = { nota: "", pedidos: ["Pedido 501", "Pedido 502", "Pedido 503"], turno: "" });
reset();

const MENU = [["janelas", "Janelas"], ["comprovantes", "Comprovantes"], ["relatorios", "Relatórios"], ["mapa", "Mapa da frota"], ["precos", "Tabela larga"], ["notas", "Notas"], ["anexos", "Anexos"], ["lote", "Lote noturno"], ["perfil", "Perfil"], ["pedidos", "Pedidos"], ["componentes", "Componentes"], ["painel", "Painel ao vivo"], ["grupos", "Menu em grupos"], ["envio", "Envio de lote"]];
const page = (title, body, script = "") => `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>${title}</title>
<style>*{box-sizing:border-box}body{margin:0;font:15px/1.5 "Segoe UI",Roboto,Arial,sans-serif;color:#1d2733;background:#f3f5f7}
nav{position:sticky;top:0;z-index:5;background:#fff;border-bottom:1px solid #d5dbe1;display:flex;flex-wrap:wrap;gap:2px 16px;padding:10px 24px}nav a{color:#1b4f8f;text-decoration:none;padding:4px 2px}nav a:hover{text-decoration:underline}
main{max-width:1040px;margin:24px auto;padding:0 24px}h1{font-size:26px;margin:0 0 16px}.caixa{background:#fff;border:1px solid #d5dbe1;border-radius:6px;padding:18px 20px;margin-bottom:16px}
button,.botao{font:inherit;padding:8px 16px;border:1px solid #1b4f8f;background:#1b4f8f;color:#fff;border-radius:5px;cursor:pointer;text-decoration:none;display:inline-block}button:disabled{opacity:.5}
input,textarea,select{font:inherit;padding:7px 10px;border:1px solid #9aa7b4;border-radius:5px}label{display:block;font-weight:600;margin:10px 0 4px}table{border-collapse:collapse}td,th{border:1px solid #d5dbe1;padding:8px 14px;text-align:left;white-space:nowrap}
.aviso{position:fixed;right:24px;bottom:24px;background:#14532d;color:#fff;padding:12px 18px;border-radius:6px}</style>
<nav>${MENU.map(([u, n]) => `<a href="/${u}">${n}</a>`).join("")}</nav><main><h1>${title}</h1>${body}</main><script>const $=(s)=>document.querySelector(s);const post=(u,b)=>fetch(u,{method:"POST",body:JSON.stringify(b)}).then(r=>r.json());${script}</script></html>`;

const views = {
  "/": () => page("Início", `<div class="caixa">Escolha uma opção no menu.</div>`),
  "/janelas": () => page("Janelas", `<div class="caixa"><table id="lista"><tr><th>Registro</th><th>Dono</th></tr><tr><td>Registro 42</td><td>Lia</td></tr><tr><td>Registro 43</td><td>Davi</td></tr></table><p><button id="excluir">Excluir registro 42</button> <button id="apelido">Dar apelido</button> <button id="avisar">Enviar resumo</button></p><p id="saida" role="status"></p></div>`,
    `$("#excluir").onclick=()=>{if(confirm("Excluir o registro 42?\\nEsta ação não pode ser desfeita.")){$("#lista").rows[1].remove();$("#saida").textContent="1 registro excluído"}};
     $("#apelido").onclick=()=>{const n=prompt("Qual é o apelido do registro 43?");if(n)$("#lista").rows[$("#lista").rows.length-1].cells[1].textContent=n};
     $("#avisar").onclick=()=>{alert("Resumo enviado para 3 pessoas.");$("#saida").textContent="Resumo enviado"}`),
  "/comprovantes": () => page("Comprovantes", `<div class="caixa"><p>Pagamento 7788, de R$ 310,00.</p><a class="botao" href="/comprovante" target="_blank">Abrir comprovante</a></div>`),
  "/comprovante": () => `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Comprovante</title><body style="font:18px/1.6 Georgia,serif;margin:60px;background:#fffdf6"><h1>Comprovante 7788</h1><p>Valor pago: R$ 310,00</p><p>Autenticação: ZX91</p><button onclick="window.close()" style="font:inherit;padding:8px 18px">Fechar comprovante</button></body></html>`,
  "/relatorios": () => page("Relatórios", `<div class="caixa"><p>Fechamento de novembro</p><a class="botao" href="/fechamento.csv" download>Baixar planilha</a></div>`),
  "/mapa": () => page("Mapa da frota", `<div class="caixa"><p>O mapa vem de outro sistema, dentro de um quadro.</p><iframe src="/mapa-interno" title="Mapa" style="width:100%;height:360px;border:1px solid #9aa7b4"></iframe></div>`),
  "/mapa-interno": () => `<!doctype html><meta charset="utf-8"><body style="font:15px Arial;margin:20px"><div style="height:420px;background:#e6eef5;padding:12px">Região Sul</div><button id="b" style="padding:8px 14px">Localizar caminhão 12</button><p id="r"></p><script>b.onclick=()=>setTimeout(()=>r.textContent="Caminhão 12 em Aurora, a 40 km do destino",300)</script></body>`,
  "/precos": () => page("Tabela larga", `<div class="caixa" style="overflow-x:auto"><table><tr>${Array.from({ length: 22 }, (_, i) => `<th>Faixa ${i + 1}</th>`).join("")}<th>Valor final</th></tr><tr>${Array.from({ length: 22 }, (_, i) => `<td>R$ ${i + 10},00</td>`).join("")}<td>R$ 77,40</td></tr></table></div>`),
  "/notas": () => page("Notas", `<div class="caixa"><form id="f"><label for="n">Nota do dia</label><input id="n" value="${state.nota.replace(/"/g, "&quot;")}" style="width:420px"> <button>Salvar nota</button></form><label for="v">Valor do frete</label><input id="v" inputmode="numeric" placeholder="R$ 0,00"><label for="d">Data da coleta</label><input id="d" type="date"><p id="resumo" role="status"></p></div>`,
    `$("#f").onsubmit=async(e)=>{e.preventDefault();await post("/api/nota",{nota:$("#n").value});const t=document.createElement("div");t.className="aviso";t.textContent="Nota salva";document.body.append(t);setTimeout(()=>t.remove(),2500)};
     $("#v").oninput=(e)=>{const c=Number(e.target.value.replace(/\\D/g,""))/100;e.target.value=c.toLocaleString("pt-BR",{style:"currency",currency:"BRL"}).replace(/\\u00a0/g," ")};
     $("#d").onchange=()=>$("#resumo").textContent="Coleta marcada para "+$("#d").value.split("-").reverse().join("/");
     addEventListener("beforeunload",(e)=>{if($("#v").value)e.preventDefault()})`),
  "/anexos": () => page("Anexos", `<div class="caixa"><label for="a">Anexar nota fiscal</label><input id="a" type="file"><ul id="l"></ul></div>`, `$("#a").onchange=()=>{for(const f of $("#a").files){const li=document.createElement("li");li.textContent=f.name+", "+f.size+" bytes";$("#l").append(li)}}`),
  "/lote": () => page("Lote noturno", `<div class="caixa"><button id="p">Processar lote</button><p id="s" role="status">Parado</p></div>`, `$("#p").onclick=async()=>{$("#p").disabled=true;$("#s").textContent="Processando 1.284 viagens...";await fetch("/api/lento");$("#s").textContent="Lote concluído: 1.284 viagens calculadas";$("#p").disabled=false}`),
  "/perfil": () => page("Perfil", `<div class="caixa" id="c">Carregando...</div>`, `const t=sessionStorage.getItem("token");fetch("/api/eu",{headers:{authorization:t||""}}).then(r=>r.json()).then(d=>{$("#c").innerHTML=d.nome?"<p>Olá, <b>"+d.nome+"</b></p><p>Perfil: "+d.perfil+"</p>"+(d.perfil==="Gestor"?"<button>Aprovar pagamentos</button>":"<p>Você não tem acesso a pagamentos.</p>"):'<p>Entre para continuar.</p><a class="botao" href="/entrar">Entrar</a>'})`),
  "/entrar": () => page("Entrar", `<div class="caixa"><form id="f"><label for="u">Usuário</label><input id="u"><label for="s">Senha</label><input id="s" type="password"><p><button>Entrar no sistema</button></p></form></div>`, `$("#f").onsubmit=async(e)=>{e.preventDefault();const r=await post("/api/entrar",{u:$("#u").value,s:$("#s").value});if(r.token){sessionStorage.setItem("token",r.token);location="/perfil"}}`),
  "/pedidos": () => page("Pedidos", `<div class="caixa"><ul id="l">${state.pedidos.map((p) => `<li>${p}</li>`).join("")}</ul><button id="n">Novo pedido</button></div>`, `$("#n").onclick=async()=>{const p=await post("/api/pedido",{});await new Promise(r=>setTimeout(r,200));const li=document.createElement("li");li.textContent=p.nome;$("#l").append(li)}`),
  "/componentes": () => page("Componentes", `<div class="caixa"><seletor-turno></seletor-turno></div><div class="caixa"><style>.sub{display:none;position:absolute;background:#fff;border:1px solid #9aa7b4;padding:6px}.pai:hover .sub{display:block}</style><div class="pai" style="display:inline-block;position:relative"><button aria-haspopup="true">Mais opções</button><div class="sub"><button id="x">Exportar turno</button></div></div><p id="r" role="status"></p></div><div style="height:900px"></div><div class="caixa"><label style="cursor:pointer"><input type="checkbox" id="ac" style="position:absolute;opacity:0;width:0;height:0">Aceito o turno extra</label><p id="t"></p></div>`,
    `customElements.define("seletor-turno",class extends HTMLElement{connectedCallback(){const s=this.attachShadow({mode:"open"});s.innerHTML='<button style="font:inherit;padding:8px 14px">Turno da noite</button><p></p>';s.querySelector("button").onclick=()=>s.querySelector("p").textContent="Turno escolhido: noite, das 22:00 às 06:00"}});
     $("#x").onclick=()=>$("#r").textContent="Turno exportado";$("#ac").onchange=()=>$("#t").textContent=$("#ac").checked?"Turno extra aceito":""`),
  "/grupos": () => page("Menu em grupos", `<style>.g ul,.voo ul{list-style:none;margin:0;padding:0 0 0 18px}.g ul{max-height:0;overflow:hidden}.g.on ul{max-height:200px}.g button{background:none;border:0;color:#1d2733;font-weight:600}.g a,.voo a{display:block;padding:5px 0;color:#1b4f8f;cursor:pointer}.voo{position:relative;width:120px;padding:8px 16px;font-weight:600}.voo ul{display:none;position:absolute;left:112px;top:0;background:#fff;border:1px solid #9aa7b4;padding:4px 14px}.voo:hover ul{display:block}</style>
<div class="caixa" style="display:flex;gap:60px"><div role="navigation" aria-label="Módulos" style="width:240px">${[["Frota", ["Consulta", "Manutenção"]], ["Financeiro", ["Consulta", "Repasses"]]].map(([g, itens]) => `<div class="g"><button>${g}</button><ul>${itens.map((i) => `<li><a data-t="${g}: ${i}">${i}</a></li>`).join("")}</ul></div>`).join("")}<div class="voo"><span>Ferramentas</span><ul><li><a data-t="Ferramentas: Calculadora">Calculadora</a></li></ul></div></div><p id="r" role="status">Nenhum módulo aberto</p></div>`,
    `document.querySelectorAll(".g button").forEach(b=>b.onclick=()=>b.parentElement.classList.toggle("on"));document.querySelectorAll("[data-t]").forEach(a=>a.onclick=()=>$("#r").textContent="Módulo aberto: "+a.dataset.t)`),
  "/envio": () => page("Envio de lote", `<div class="caixa"><button id="e">Enviar lote</button><p id="s" role="status">3 notas prontas</p></div>`, `$("#e").onclick=async()=>{$("#e").disabled=true;$("#e").textContent="Enviando...";await post("/api/envio",{});$("#e").textContent="Enviar lote";$("#e").disabled=false;$("#s").textContent="3 notas enviadas"}`),
  "/painel": () => page("Painel ao vivo", `<div class="caixa"><canvas id="c" width="900" height="120"></canvas><p>Pedidos na fila: <b id="q">18</b></p><button id="b">Pausar painel</button></div>`, `let on=1,x=0;const g=$("#c").getContext("2d");(function d(){if(on){g.fillStyle="#fff";g.fillRect(0,0,900,120);g.fillStyle="#1b4f8f";for(let i=0;i<60;i++)g.fillRect(i*15,60+50*Math.sin((i+x)/5),10,8);x+=.4}requestAnimationFrame(d)})();setInterval(()=>fetch("/api/eu"),700);$("#b").onclick=()=>{on=0;$("#b").textContent="Painel pausado"}`),
};

const api = {
  "/api/reset": () => (reset(), { ok: true }),
  "/api/nota": (b) => ((state.nota = b.nota), { ok: true }),
  "/api/pedido": () => (state.pedidos.push(`Pedido ${501 + state.pedidos.length}`), { nome: state.pedidos.at(-1) }),
  "/api/envio": () => ({ ok: true }), // responde na hora: "Enviando..." some antes de alguém ler
  "/api/lento": () => new Promise((r) => setTimeout(() => r({ ok: true }), 5000)),
  "/api/entrar": (b) => ({ token: b.s === "segredo-de-teste" ? (b.u === "gestor" ? "g1" : "c1") : null }),
  "/api/eu": (_, req) => ({ g1: { nome: "Lia Prado", perfil: "Gestor" }, c1: { nome: "Davi Luz", perfil: "Consulta" } })[req.headers.authorization] ?? {},
};

http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, "http://x");
  if (api[pathname]) {
    let body = "";
    for await (const c of req) body += c;
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify(await api[pathname](body ? JSON.parse(body) : {}, req)));
  }
  if (pathname === "/fechamento.csv") {
    res.writeHead(200, { "content-type": "text/csv", "content-disposition": 'attachment; filename="fechamento-11.csv"' });
    return res.end("viagem;valor\n1;10\n");
  }
  const view = views[pathname];
  if (pathname === "/perfil") await new Promise((r) => setTimeout(r, 600)); // página lenta
  res.writeHead(view ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
  res.end(view ? view() : "404");
}).listen(PORT, "127.0.0.1", () => console.log(`app-casos em http://localhost:${PORT}`));
