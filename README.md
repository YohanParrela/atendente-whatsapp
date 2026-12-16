# Atendente de WhatsApp com IA

Responde clientes, marca, remarca e cancela horários. Tudo cai no painel da barbearia.
Cada cliente recebe uma cópia separada, com banco e senhas próprios.

## Ligar

1. Abra o Docker Desktop.
2. Na primeira vez, rode `npm install` e depois `npm run setup`, que cria o arquivo `.env`.
3. No `.env`, cole a chave da River em `AI_API_KEY`. Nunca envie esse arquivo a ninguém.
4. Rode `docker compose up -d --build`.
5. Abra http://localhost:3000. A senha está no `.env`, em `PANEL_PASSWORD`.
6. Na aba WhatsApp, toque em Conectar e leia o QR code. Para testes, use um chip separado.

Mudou o `.env` ou `config/cliente.ts`? Rode o passo 4 de novo.

## Testar a IA

Na aba Testar do painel, converse com a IA como se fosse um cliente. Não precisa de WhatsApp, e cada resposta gasta créditos da River.
O horário marcado aparece na agenda como "Teste" e ocupa a vaga até você tocar em "Limpar teste".

Com o Docker ligado e a chave no `.env`, rode `npm run test:ia`. São 23 conversas, e cada rodada gasta créditos da River.
Só siga em frente se o resultado for aprovado. Rode de novo a cada troca de modelo ou de instrução.

As regras de agenda têm testes próprios, sem custo: `npm test`.

## Avisos ao barbeiro

Com `telefoneAviso` preenchido em `config/cliente.ts`, esse WhatsApp recebe uma mensagem quando a IA marca, remarca ou cancela, quando um cliente avisa que vai atrasar e quando alguém precisa de atendimento humano.
Use um número diferente do conectado.

## Atraso

Na agenda de hoje, toque em Atraso, escolha o barbeiro e os minutos. O painel mostra quem é afetado, e só envia depois que você confirmar.
Espaço vazio na agenda absorve o atraso. Quem foi marcado à mão não recebe mensagem. O horário na agenda não muda.

Se for o cliente que avisar que vai atrasar, a IA anota e o horário dele fica marcado em vermelho na agenda.

## Áudio

Sem `TRANSCRIPTION_API_KEY`, a IA pede para o cliente escrever. Com uma chave da Groq, ela transcreve.

## Cliente novo

1. Baixe o código com `git clone https://github.com/YohanParrela/atendente-whatsapp.git nome-do-cliente` e apague a pasta `.git` de dentro. Assim os dados do cliente nunca vão para o GitHub.
2. Edite `config/cliente.ts`: nome, endereço, horários, barbeiros, serviços e preços. Preencha também o `telefoneAviso`.
3. Siga "Ligar" em um servidor próprio daquele cliente.
