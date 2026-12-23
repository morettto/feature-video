# Tabela de preços por operadora de saúde

Antes, toda consulta era cobrada pela tabela particular, mesmo quando a operadora de saúde tinha valores próprios. Agora a tabela vinculada à operadora do paciente tem prioridade.

App: http://localhost:4410 (`npm start`). Não pede login. `POST /api/reset` devolve os dados ao estado inicial.

## Critérios de aceite

1. **Tabela da operadora vence a particular.** A tabela 215 cobra R$ 240,00 pelo ultrassom na unidade Centro e está vinculada à Alfa Saúde. A particular 214 cobra R$ 380,00 pelo mesmo exame. A consulta 48217, da Alfa, deve ser calculada pela tabela 215.
2. **Consulta sem operadora usa a particular.** A consulta 48230 não tem operadora de saúde e deve ser calculada pela tabela 214, com R$ 380,00.
3. **Vincular operadora pela tela da tabela.** No cadastro da tabela 216, vincular a Vale Sul Saúde mostra a operadora no painel Operadoras vinculadas e na listagem.
4. **Chave desligada volta ao comportamento anterior.** Com o parâmetro "Usar tabela por operadora de saúde" desligado, a consulta 48217 volta a usar a particular 214.
5. **CPF obrigatório no cadastro de paciente.** Salvar sem CPF mostra "CPF obrigatório"; o campo Operadora de saúde só aparece para o pagamento Convênio.
