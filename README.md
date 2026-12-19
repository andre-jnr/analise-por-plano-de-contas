# Relatório de pagamentos por plano de contas

Painel de análise de custos. Mostra o que foi pago e o que falta pagar, separado por **plano de contas**:

| Plano de contas | O que entra | Exemplos |
| --- | --- | --- |
| **Custos variáveis** (`CUSTO VARIAVEL`) | Despesas que sobem e descem com o movimento da loja | embalagens e descartáveis, fretes, diárias, rescisões, manutenção, serviços de terceiros, impostos sobre venda |
| **Custos fixos** (`CUSTO FIXO`) | Despesas que se repetem todo mês, vendendo muito ou pouco | salários, aluguel, energia, internet, sistema, vale-transporte |
| **Ativos (revenda e produção)** (`ATIVO (COMPRAS)`) | Compras de mercadoria para revender e insumos de produção | fornecedores de carnes, FLV, bebidas, frios, transferências do CD, padaria, temperados |

O plano de cada conta contábil vem da planilha `dados/classificação_pagamentos.xlsx`, coluna **PLANO DE CONTAS**. É a mesma planilha do *Relatório gerencial HTML*. A coluna **CLASSIFICAÇÃO** separa PRODUTOS PARA REVENDA de DESPESAS OPERACIONAIS, e a coluna **GRUPO** agrupa as contas parecidas.

Os dados vêm ao vivo do SISMOURA, somente leitura.

- **Porta:** 3017 (`PORT` no `.env`)
- **Tecnologia:** Python 3.10+ com Flask (Waitress em produção), `mssql-python` e `openpyxl`. A página não usa nada da internet (HTML, CSS e JS próprios).
- **Unidades:** escolhidas no `.env`. Hoje só a Morada do Sol.

## Como iniciar

```bat
pip install -r requirements.txt
python app.py            :: local, só neste computador -> http://localhost:3017
python app.py --producao :: servidor, acessível pela rede
python app.py --testar   :: testa a conexão com o banco de cada unidade
```

Ou clique duas vezes em **Abrir Painel.bat**.

## Colocar outras unidades (pelo `.env`)

O `.env` tem duas partes: a linha `LOJAS`, que diz quais unidades aparecem, e um bloco de cadastro para cada unidade.

**1. Confira se a unidade está cadastrada.** Cada unidade tem um apelido e um bloco assim:

```ini
LOJA_PARQUE10_NOME=Parque Dez
LOJA_PARQUE10_SERVIDOR=serverprq10
LOJA_PARQUE10_BANCO=sismoura
```

O apelido é o que vem depois de `LOJA_` (aqui, `PARQUE10`). Parque Dez, Ponta Negra, Monte das Oliveiras, CD e Flores já estão cadastradas no `.env`.

**2. Coloque o apelido na linha `LOJAS`,** em minúsculas e separado por vírgula. A ordem da linha é a ordem do seletor:

| Quero ver | Linha no `.env` |
| --- | --- |
| Só Morada do Sol | `LOJAS=moradadosol` |
| Morada do Sol e Parque Dez | `LOJAS=moradadosol,parque10` |
| Só a Ponta Negra | `LOJAS=pontanegra` |
| Todas | `LOJAS=moradadosol,parque10,pontanegra,monte,flores,cd` |

**3. Reinicie o painel.** Feche a janela do `Abrir Painel.bat` e abra de novo. No servidor, reinicie a tarefa agendada ou o computador.

Com mais de uma unidade, aparece o seletor **Unidade** no topo da página. Uma unidade fora de `LOJAS` não aparece e o banco dela nunca é consultado.

**Unidade nova (que ainda não tem bloco):** escolha um apelido curto, sem espaços nem acentos (ex.: `centro`). Crie o bloco e coloque o apelido em `LOJAS`:

```ini
LOJAS=moradadosol,centro

LOJA_CENTRO_NOME=Loja Centro
LOJA_CENTRO_SERVIDOR=nome-ou-ip-do-servidor
LOJA_CENTRO_BANCO=nome-do-banco
```

**Login do banco:** todas as unidades usam `DB_USUARIO` e `DB_SENHA`. Se uma unidade tiver login próprio (como a Flores), acrescente ao bloco dela:

```ini
LOJA_FLORES_USUARIO=usuario
LOJA_FLORES_SENHA=senha
```

Depois de mexer, rode `python app.py --testar`. Ele mostra `OK` ou o motivo da falha para cada unidade.

> As senhas ficam só no `.env`, que não vai para o git nem para o navegador. Para criar um `.env` do zero, copie o `.env.example` e preencha.

## O que tem em cada aba

No topo, escolha o período (mês inicial e final, ou os atalhos 3, 6 e 12 meses e Ano). Escolha também o plano de contas: **Custos variáveis**, **Custos fixos**, **Ativos (revenda e produção)** ou **Todos**. O plano vale para todas as abas.

| Aba | O que mostra |
| --- | --- |
| **Visão geral** | Total pago, último mês contra o anterior, média mensal, peso do plano no total pago e o que está em aberto. Também mostra a distribuição entre os planos (clique para trocar), o gráfico por mês com a variação, os maiores aumentos e as maiores contas, fornecedores e grupos. |
| **Pagamentos** | Um pagamento por linha: código, fornecedor, conta contábil, datas de emissão, pagamento e vencimento, valor pago, observação, origem, classificação, plano de conta, grupo e mês. |
| **Resumo por conta** | Total por plano de contas (todos os planos, para comparar) e total por conta contábil, com média por mês e percentual. |
| **Pagas e a pagar** | Por plano e por conta: o que foi pago no período e o que está em aberto, separado em vencido, mês atual, próximos dois meses e depois. Também lista os títulos em aberto. |
| **Evolução mensal** | Valor de cada mês e a variação para o mês anterior, por plano, conta, grupo ou fornecedor. Mostra os maiores aumentos e reduções entre dois meses à escolha. |
| **Semanal** | Pago por semana (segunda a domingo), por plano, conta, grupo ou fornecedor. |
| **Fornecedores** | Total por fornecedor, número de pagamentos, percentual, média, conta principal, último pagamento e a variação entre dois meses. |

Clicar numa conta, num fornecedor, num grupo ou num mês abre a aba **Pagamentos** já filtrada.

### Tabelas (como no Excel)

- O **funil** de cada coluna abre o filtro: pesquisa, lista de valores com caixas de marcar, "Selecionar tudo" e ordenação. Em valores e datas também há o filtro **De / Até**.
- Pesquisar no filtro marca só os valores encontrados, como no Excel.
- A **pesquisa geral** procura em todas as colunas. Clicar no título da coluna ordena.
- Os filtros ativos aparecem como etiquetas acima da tabela. O × tira o filtro, e **Limpar filtros** tira todos.
- A linha **Total** soma só o que está filtrado.
- O botão verde **Excel** baixa a tabela como está na tela (com filtros e ordem) em `.xlsx`. Datas e valores saem como data e número, com filtro no cabeçalho e uma linha de total que acompanha os filtros do Excel.

## Regras de cálculo

- **Pago:** `Contas_Pagar` com `Pago = 'S'` e sem `Data_Exclusao`, pela **data de pagamento** no período. O valor é `Valor_Pago`.
- **A pagar:** títulos com `Pago` diferente de `S` e sem `Data_Exclusao`, pela **data de vencimento**. O valor é `Valor`. Mostra todos os títulos em aberto, não só os do período. "Vencido" é o que venceu antes de hoje.
- **Origem:** `Conta_Corrente = 2` → Transferência. Emissão no mesmo mês do pagamento → Mesmo mês. Emissão antes → Meses anteriores (mesma regra do Relatório gerencial).
- **Variação mês a mês:** cada mês é comparado com o mês anterior. O painel sempre busca também o mês anterior ao período, para o primeiro mês ter com quem comparar (ele aparece como "base"). O **mês em andamento** (marcado com \*) é comparado com o **mesmo período** do mês anterior. Por exemplo, de 1 a 19 de dezembro contra 1 a 19 de novembro.
- **Cores da variação:** custo que **sobe** aparece em vermelho (▲) e custo que **cai** em verde (▼).
- **Conta sem plano:** uma conta que não está na planilha de classificação entra como **NÃO CLASSIFICADO**. Ela aparece em *Todos*, e um aviso amarelo lista essas contas. Para corrigir, inclua a conta na planilha. Ela é relida sozinha quando é salva.
- **Contas fora do gerencial:** as contas de `CONTAS_FORA` no `.env` (empréstimos, compra de imóvel, distribuição de sócios...) ficam escondidas. A chave **Incluir contas fora do gerencial** mostra essas contas. A lista inicial é a mesma do Relatório gerencial.

## Ajustes no `.env`

| Variável | Para que serve | Padrão |
| --- | --- | --- |
| `PORT` | Porta do sistema | 3017 |
| `LOJAS` | Unidades exibidas (veja acima) | `moradadosol` |
| `PLANILHA_CLASSIFICACAO` | Caminho da planilha de classificação | `dados/classificação_pagamentos.xlsx` |
| `CONTAS_FORA` | Contas fora do gerencial, separadas por `;` | lista do Relatório gerencial |
| `MESES_PADRAO` | Meses que a tela abre (contando o atual) | 3 |
| `MESES_MAX` | Maior período que dá para pedir de uma vez | 24 |
| `CACHE_MINUTOS` | Por quanto tempo reaproveitar a última consulta. O botão ⟳ busca de novo na hora | 10 |
| `DB_TIMEOUT` | Tempo máximo para conectar no banco (s). A Morada do Sol é lenta | 60 |

## Estrutura

```
app.py                    rotas, cache, exportação e inicialização
backend/config.py         leitura do .env (unidades, porta, ajustes)
backend/banco.py          conexão somente leitura (READ UNCOMMITTED + rollback)
backend/consultas.py      SQL das contas pagas e em aberto
backend/classificacao.py  leitura da planilha de classificação (relida quando é salva)
backend/exportar.py       geração do .xlsx das tabelas
dados/                    classificação_pagamentos.xlsx
web/                      página (HTML, CSS e JS). É a única pasta entregue ao navegador
```

## Segurança

- Só a pasta `web/` é servida. O `.env`, a planilha e o código respondem 404.
- As mensagens de erro mostram só o motivo resumido, sem servidor, banco ou usuário.
- O painel não tem login. Mantenha-o só na rede interna (regra 5 das orientações).
