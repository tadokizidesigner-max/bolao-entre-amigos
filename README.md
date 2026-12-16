# Bolão entre Amigos — Futebol 2027 (versão de teste)

App de bolão **sem dinheiro**, só pontos e ranking, para testar com amigos por um link.
Só entram jogos de **Atlético-MG e Cruzeiro em 2027**, nos campeonatos oficiais
(Mineiro, Brasileirão, Copa do Brasil, Libertadores, Sul-Americana e Supercopa do Brasil).

## Regras já implementadas

- Conta simples com nome + PIN; cada pessoa cria seu grupo de amigos e convida pelo **código do grupo**.
- Palpite de placar até **10 minutos antes** do jogo.
- Placar exato: **5 pontos**. Acertou vencedor ou empate errando o placar: **2 pontos**.
- No clássico Atlético-MG x Cruzeiro são **2 palpites**, que pontuam separadamente e **sempre somam**
  (repetir o mesmo placar e cravar dobra os pontos).
- Palpite de **campeão de cada campeonato** e da **tabela final do Brasileirão de 1 a 20**,
  até **10/01/2027**, valendo **10 pontos** por campeão e por posição exata.
- Sem ranking semanal: **Placar Geral** acumulado por grupo + ranking de **placares exatos**.
- **Importação automática pela GOAL API gratuita** (goal-api.com): o organizador toca em
  **Sincronizar agora** na aba Organizador e o app importa só jogos de Atlético-MG e
  Cruzeiro em 2027 nos campeonatos oficiais, atualiza horários e placares finais e
  recalcula os rankings, sem duplicar jogos. O cadastro **manual** continua como reserva
  para qualquer jogo que a fonte ainda não tenha.
- Banner Galo x Raposa em ilustração própria, sem escudos oficiais.
- **App instalável no celular (PWA):** pelo mesmo link, dá para instalar na tela inicial
  do Android e do iPhone, com ícone próprio e abertura em tela cheia, sem loja de apps.
  O cache guarda só a casca do app (tela e ícones); jogos, palpites e rankings são
  sempre buscados na hora, nunca de cache velho. Sem internet, o app avisa que precisa
  de conexão.

## Pilha escolhida (e por quê)

- **Node.js** (um único servidor, quase sem dependências): simples de manter e de hospedar.
- **Render** (plano gratuito) para hospedar o app e gerar o link público.
- **Neon** (Postgres gratuito) como banco de dados compartilhado: é onde ficam contas,
  grupos, palpites e rankings de todos os amigos, sem sumir quando o servidor reinicia.
- Sem `DATABASE_URL`, o app usa um arquivo local `data.json` — ótimo para testar no seu
  computador, mas **não** use assim na hospedagem, porque o servidor gratuito apaga o arquivo.

> Aviso do plano gratuito do Render: se ninguém acessar por um tempo, o app “dorme” e o
> primeiro acesso pode demorar alguns segundos para acordar. Para teste entre amigos, tudo bem.

## Como publicar e obter o link (passo a passo)

Você vai criar 4 contas gratuitas, todas suas: GitHub, Neon, Render e GOAL API. Nenhuma pede
cartão para começar nesses planos. **Nunca compartilhe a sua `DATABASE_URL`, a sua chave da
GOAL API nem senhas** — elas são coladas só no painel do Render, nunca em arquivo do projeto
nem em conversa.

### 1. Colocar o projeto no GitHub

1. Crie uma conta em <https://github.com> (se ainda não tiver).
2. Clique em **New repository**, dê o nome `bolao-entre-amigos` e crie o repositório
   (pode ser público ou privado).
3. Na página do repositório, clique em **uploading an existing file** e envie **todos os
   arquivos desta pasta** (incluindo as pastas `public` e `test`), menos qualquer `data.json`
   ou `.env`, se existirem. Confirme com **Commit changes**.

### 2. Criar o banco gratuito no Neon

1. Crie uma conta em <https://neon.tech> (dá para entrar com a conta do GitHub).
2. Clique em **Create project**, dê um nome (ex.: `bolao`) e confirme.
3. Na tela do projeto, copie a **connection string** (começa com `postgresql://...`).
   Guarde só para colar no passo seguinte; não envie para ninguém.

### 3. Criar a chave gratuita da GOAL API (importação automática)

1. Crie uma conta gratuita em <https://goal-api.com/signup> (plano free, sem cartão:
   1.000 consultas por dia, mais do que o bolão precisa).
2. Depois do cadastro, abra o **dashboard** da GOAL API e copie a sua **API key**
   (ela começa com `gapi_`). Trate como senha: não envie para ninguém nem cole em conversa.
3. Guarde só para colar no painel do Render no passo seguinte, na variável `GOAL_API_KEY`.
   A chave fica guardada **só no servidor** — ela nunca aparece no app dos amigos.

> Observação honesta: em dezembro de 2026, a GOAL API já tinha o Campeonato Mineiro de
> 2027 carregado, mas Brasileirão, Copa do Brasil, Libertadores e Sul-Americana ainda
> constavam até 2026. Conforme as tabelas oficiais de 2027 saírem, os jogos passam a
> importar na sincronização. Se algum jogo não aparecer, cadastre manualmente na aba
> Organizador — o app nunca inventa jogo.

### 4. Publicar no Render

1. Crie uma conta em <https://render.com> (dá para entrar com a conta do GitHub).
2. Clique em **New → Blueprint**, conecte o repositório `bolao-entre-amigos` e confirme.
   O arquivo `render.yaml` deste projeto já configura o serviço gratuito.
   - Se preferir manual: **New → Web Service**, conecte o repositório, escolha o plano
     **Free**, Build Command `npm install` e Start Command `npm start`.
3. Quando o Render pedir as variáveis, cole **`DATABASE_URL`** = connection string do Neon
   e **`GOAL_API_KEY`** = chave copiada do dashboard da GOAL API.
   (No caminho manual: aba **Environment → Add Environment Variable**, uma de cada vez.)
4. Clique em **Deploy** e aguarde terminar. O Render mostra o link do app,
   algo como `https://bolao-entre-amigos.onrender.com`. **Esse é o link para os amigos.**

### 5. Testar e chamar os amigos

1. Abra o link, toque em **Criar conta** (nome + PIN), crie seu grupo e copie o **código de convite**.
2. Mande no WhatsApp o **link do app + o código do grupo**. Cada amigo cria a conta dele
   e entra no grupo pelo código.
3. Como organizador, na aba **Organizador**, toque em **Sincronizar agora** para importar
   os jogos pela GOAL API. Repita a sincronização toda semana e depois dos jogos para
   trazer horários novos e placares finais — os rankings recalculam sozinhos. Jogo que a
   fonte ainda não tiver, cadastre manualmente na mesma aba.
4. No fim da temporada, preencha a **conferência oficial** (campeões reais e tabela final real)
   na aba Organizador para pontuar os palpites de longo prazo.

## Instalar como app no celular

Não precisa de Google Play nem App Store: o mesmo link instala como app.

- **Android (Chrome):** abra o link do app e toque no botão **Instalar app** que
  aparece na tela inicial do Bolão. Se ele não aparecer, toque nos três pontinhos do
  Chrome e escolha **Instalar app** ou **Adicionar à tela inicial**.
- **iPhone/iPad (Safari):** abra o link, toque em **Compartilhar** (o quadrado com a
  seta para cima) e depois em **Adicionar à Tela de Início**.

Depois de instalado, o Bolão entre Amigos ganha ícone próprio na tela inicial e abre
em tela cheia, como um app de loja. As contas, grupos e palpites são os mesmos do
link — instalar não cria uma conta nova nem apaga nada.

### Arquivos da versão instalável (para subir no GitHub)

Se o app já estava publicado e você só quer atualizar para a versão instalável,
suba estes arquivos mantendo cada um no seu lugar — atenção: os arquivos de dentro
de `public/` precisam continuar **dentro da pasta `public`** no GitHub (se o upload
achatar a pasta, renomeie cada arquivo para `public/nome-do-arquivo` pelo lápis de
editar, como foi feito com o `index.html`):

- `public/index.html` (alterado)
- `public/manifest.webmanifest` (novo)
- `public/sw.js` (novo)
- `public/icon-192.png` (novo)
- `public/icon-512.png` (novo)
- `public/icon-maskable-512.png` (novo)
- `public/apple-touch-icon.png` (novo)
- `server.js` (alterado)
- `README.md` (alterado, opcional)

Depois do upload, o Render republica sozinho no mesmo link e os dados dos amigos
ficam preservados no Neon. Quem já tinha o link aberto pode precisar fechar e abrir
de novo uma vez para o navegador reconhecer a versão instalável.

## Variáveis de ambiente

| Variável | Para quê | Onde cadastrar |
| --- | --- | --- |
| `DATABASE_URL` | Conexão com o Postgres do Neon (dados compartilhados e permanentes) | Painel do Render → Environment |
| `GOAL_API_KEY` | Chave gratuita da GOAL API para importação automática de jogos/resultados | Painel do Render → Environment |
| `PORT` | Porta do servidor | O Render define sozinho; localmente o padrão é 3000 |

Sem `GOAL_API_KEY`, o app mostra “aguardando configuração” na importação e o cadastro
manual continua valendo. O `.env.example` mostra o formato, sem valores reais.

## Rodar e testar no seu computador (opcional)

Requer Node.js 18 ou mais novo.

```bash
npm install
npm test     # testa cadastro, grupo, convite, clássico, resultado e rankings
npm start    # abre em http://localhost:3000 usando o arquivo local data.json
```

## Como atualizar depois

1. Altere os arquivos (ou peça a alteração e receba os arquivos novos).
2. Envie a versão nova para o GitHub (upload de novo ou `git push`).
3. O Render detecta a mudança e publica sozinho; o link continua o mesmo e os dados
   dos amigos ficam preservados no Neon.

## Segurança e limites desta versão de teste

- Login por nome + PIN é propositalmente simples para teste entre amigos; não reutilize
  um PIN de banco ou de outro serviço importante.
- Só o organizador de cada grupo cadastra jogos, resultados e a conferência oficial.
- Os PINs são guardados com hash (não em texto puro) e as sessões também.
- Antes de pensar em Google Play, vale trocar o login por “Entrar com Google” e revisar
  política de privacidade — isso é etapa posterior, não bloqueia o teste com amigos.
