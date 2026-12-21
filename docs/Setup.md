# Execução e validação

## Dependências

- Aplicação estática: navegador moderno com Fetch, AbortController/AbortSignal.timeout, módulos Intl e dialog nativo. Não abrir por `file://`.
- Servidor para contas/TopDeck e testes: Node.js 22.13+ (Node 24 recomendado) e npm.
- Não há banco local, Docker, build ou dependência de produção. Decks e wishlist exigem a [migração SQL no Supabase](ListasDaConta.md). Contas usam Supabase Auth; veja [configuração de cadastro e login](Autenticacao.md).

## Instalação e servidor completo

Na raiz do repositório:

```powershell
npm ci
Copy-Item -LiteralPath .env.example -Destination .env
npm start
```

Abra `http://127.0.0.1:5500`. `.env` é opcional para iniciar; sem a chave, catálogo, Lands e torneios Pokémon funcionam e Magic competitivo informa a configuração ausente.

`npm start` inicia sem monitorar arquivos e é o comando usado em produção. Para recarga automática no desenvolvimento local, com `.env` criado, use `npm run dev`.

No Render, mantenha o build `npm ci --omit=dev` e o start `npm start`. Configure as variáveis no painel do serviço; não é necessário publicar `.env`. O servidor usa `PORT` fornecido pela plataforma e escuta em `0.0.0.0` quando `RENDER=true` ou `NODE_ENV=production`, salvo um `HOST` explícito.

Variáveis:

| Variável | Padrão | Uso |
| --- | --- | --- |
| `PORT` | `5500` | Porta HTTP |
| `HOST` | `127.0.0.1` | Interface do servidor local |
| `TOPDECK_API_KEY` | vazio | Chave de leitura da TopDeck, exclusiva do servidor |
| `STORE_TIMEOUT_MS` | 8000 | Tempo máximo de uma tentativa HTTP |
| `STORE_DEADLINE_MS` | 25000 | Limite da coleta de uma carta, incluindo filas |
| `STORE_INTERVAL_MS` | 500 | Intervalo mínimo entre inícios no mesmo domínio |
| `STORE_RETRIES` | 1 | Novas tentativas para falhas transitórias, de 0 a 3 |
| `STORE_TTL_OFFER_MS` | 600000 | Validade máxima da oferta no servidor |
| `STORE_TTL_EMPTY_MS` | 60000 | Validade de busca e resultado sem ofertas |
| `STORE_TTL_FAILURE_MS` | 15000 | Pausa após falha, sujeita ao Retry-After da origem |

A configuração fica em `server/store-prices.js`. O navegador limita a validade pela coleta original, pelos padrões de `js/offer-model.js` e por `expiresAt` do servidor. Aumentar o TTL do servidor não amplia o limite local. O cliente espera até 35 segundos por requisição. Mantenha a coleta abaixo desse teto.

Obtenha a chave no [portal de desenvolvedores TopDeck](https://topdeck.gg/docs/tournaments-v2) e preencha `.env` localmente. Não a coloque em HTML, JavaScript de navegador, parâmetros de URL ou Git. Reinicie o servidor ao mudar variáveis. `.env` e `node_modules` são ignorados. O servidor disponibilizado é de desenvolvimento; qualquer publicação exige hospedagem HTTPS apropriada e aplicação das condições das fontes.

O catálogo Scryfall, TCGdex e os endpoints públicos Limitless usados não exigem credenciais. Nenhum serviço pago foi habilitado.

## Modo estático

Para manter o fluxo original, Live Server ou outro servidor estático também funciona:

```powershell
python -m http.server 5500
```

Esse modo não disponibiliza contas, login, cotações de lojas ou o proxy TopDeck. Não execute ambos os servidores na mesma porta.

Entradas úteis:

- `login.html`: cadastro e login com e-mail e senha (Supabase configurado); [teste e persistência local](MeusDecks.md).
- `card.html`: catálogo automático de Magic.
- `card.html?game=pokemon&name=Pikachu`: pesquisa Pokémon.
- `card.html?view=lands`: catálogo especializado de terrenos.
- `competitive.html?game=pokemon`: resultados públicos Limitless.
- `competitive.html?game=mtg`: resultados TopDeck, após configurar servidor/chave.

## Testes

```powershell
npm run check
npm test
npm run test:live
```

`check` verifica sintaxe JavaScript e referências locais de assets HTML. `test` usa `node:test`, respostas determinísticas identificadas como fixtures e jsdom para comportamento de páginas, erros, importações, preços, localização, estatísticas e proxy. Os testes não precisam de chaves nem rede externa.

`test:live` é opcional e utiliza rede: verifica os 14 ciclos na Scryfall, busca/detalhes/exclusão de Pocket e correspondência de impressão TCGdex, além de campeonatos e classificação Limitless. Respeita a fila dos provedores. Não valida TopDeck autenticada; essa validação depende de chave real e pode ser feita pela página competitiva com o servidor configurado. Uma falha de rede não deve ser substituída por resultados fictícios.

## Verificação visual

Para repetir a verificação sem modificar as dependências do projeto, use Chrome instalado e Playwright com WebKit em uma pasta separada. Os comandos abaixo usam PowerShell.

```powershell
$playwrightDir = Join-Path $env:TEMP 'teamsandwich-browser'
npm install --prefix $playwrightDir --no-save playwright
$env:NODE_PATH = Join-Path $playwrightDir 'node_modules'
& (Join-Path $env:NODE_PATH '.bin\playwright.cmd') install webkit
node scripts/browser-check.js
```

O roteiro intercepta os pedidos HTTP, incluindo sessão e biblioteca, e carrega os arquivos locais. Ele grava capturas e métricas em `.preview/audit/after`. Use `--quick` para 320 × 568 ou `--chrome` para um único motor. Para comparar outra revisão extraída em pasta separada, indique essa pasta em `BROWSER_ROOT`, defina `BROWSER_OUTPUT` para uma pasta diferente e use `--baseline`. Esse modo registra os problemas iniciais sem exigir os controles novos.

O comando opcional `node scripts/audit-sources.js` consulta as nove vitrines, YGOPRODeck, OPTCG e Bank of Canada. Cada linha JSON registra um resultado ou erro. A primeira carta encontrada serve para conferir o formato da resposta. A confirmação da impressão exige o comparador de inventário. Evite repetir as sondagens em sequência. Veja os [resultados e limites](../AUDITORIA_PRECIFICACAO_MOBILE.md).

## Solução de problemas

- Mensagem `TOPDECK_API_KEY`: usar `npm start` e configurar a chave; servidor estático sozinho não basta.
- 429: aguardar o cooldown antes de repetir. Não criar outras chaves para contornar limites.
- Preço Pokémon ausente: pode não existir variante/ID de mercado validável; detalhes identificam a cobertura limitada.
- Nome de carta na interface em outro idioma: a tradução da interface não altera o idioma oficial dos dados.
- Importação não persistida: permitir armazenamento de sessão; o parser informa formato inválido ou limite excedido.
- Limpar preferência/cache: remover `lang`, `scryfallCache`, `tcgdexCache` ou `fileCards` pelo armazenamento do navegador, conforme necessário. Nenhum cache contém chaves privadas.
