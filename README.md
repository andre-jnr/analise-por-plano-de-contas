# Relatório de pagamentos por plano de contas

Painel de análise de custos. Mostra o que foi pago e o que falta pagar, separado por **plano de contas**:

| Plano de contas | O que entra | Exemplos |
| --- | --- | --- |
| **Custos variáveis** (`CUSTO VARIAVEL`) | Despesas que sobem e descem com o movimento da loja | embalagens e descartáveis, fretes, diárias, rescisões, manutenção, serviços de terceiros, impostos sobre venda |
| **Custos fixos** (`CUSTO FIXO`) | Despesas que se repetem todo mês, vendendo muito ou pouco | salários, aluguel, energia, internet, sistema, vale-transporte |
| **Ativos (revenda e produção)** (`ATIVO (COMPRAS)`) | Compras de mercadoria para revender e insumos de produção | fornecedores de carnes, FLV, bebidas, frios, transferências do CD, padaria, temperados |

O plano de cada conta contábil vem da **classificação das contas** (`dados/classificacao.json`), feita na aba **Classificação das contas** do próprio painel, a partir das contas que já existem no SISMOURA. Além do plano, cada conta tem a **classificação** (PRODUTOS PARA REVENDA ou DESPESAS OPERACIONAIS), o **grupo**, que junta contas parecidas, e a marcação **fora do gerencial**.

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
python app.py --novo-superusuario :: cria ou redefine um superusuário (pede usuário e senha)
```

Ou clique duas vezes em **Abrir Painel.bat**.

## Publicar no servidor (Windows)

1. Copie a pasta do projeto para o servidor. Leve junto o `dados/usuarios.json` (os usuários, como o superusuário **andre**) e o `dados/classificacao.json`: eles não vão pelo git.
2. Tenha o Python 3.10+ instalado.
3. Crie o `.env` a partir do `.env.example`, com o login dos bancos SISMOURA.
4. Clique duas vezes em `servidor\instalar.bat` e confirme o pedido de administrador.

Sobe sozinho ao ligar o computador (tarefa agendada "Pagamentos por plano de contas (3017)"), reinicia se cair,
e fica acessível em http://NOME-DO-SERVIDOR:3017. Log: `logs\servidor.log`.
Para atualizar: copie os arquivos novos e rode o `instalar.bat` de novo. Não sobrescreva a pasta `dados\` do servidor: ela tem a classificação e os usuários de lá.
Para remover: `servidor\desinstalar.bat` (não apaga dados).

## Login e usuários

O painel pede **usuário e senha**. Sem login, nenhuma tela e nenhuma rota de dados responde.

O superusuário cadastra as outras pessoas na aba **Usuários** (em *Configuração*, só ele vê):

1. Clique em **Novo usuário** e digite o nome. O usuário (login) é sugerido a partir do nome, por exemplo *maria.silva*, e a senha inicial já vem gerada. Dá para trocar os dois.
2. Escolha o perfil:
   - **Superusuário**: vê tudo, classifica as contas e cadastra usuários.
   - **Classifica contas**: vê tudo e altera a classificação das contas.
   - **Só consulta**: vê os relatórios e exporta para Excel, sem alterar nada.
3. Clique em **Criar usuário**. Aparece uma janela com o endereço, o usuário e a senha, e o botão **Copiar** para mandar para a pessoa.
4. Com a opção **Pedir para a pessoa criar a própria senha** ligada (o padrão), no primeiro acesso o painel obriga a pessoa a trocar a senha recebida por uma só dela.

Clicar num usuário permite mudar o nome e o perfil, definir uma nova senha (por exemplo, quando a pessoa esquecer), desativar ou excluir. Ao desativar ou trocar a senha, a sessão aberta da pessoa cai na hora. Ninguém pode desativar, rebaixar ou excluir a si mesmo, e sempre fica pelo menos um superusuário ativo.

Cada pessoa troca a própria senha pelo **ícone de chave** no rodapé do menu. O ícone ao lado é o **Sair**.

**Como os usuários são guardados**
- Ficam em `dados/usuarios.json`, que não vai para o git e não é servido pelo navegador. As senhas são guardadas só como hash (scrypt, com sal); ninguém consegue ler a senha no arquivo.
- O login vale por `SESSAO_HORAS` (12 horas por padrão). O cookie é assinado com a chave `SEGREDO_SESSAO` do `.env` ou, se ela estiver vazia, com a chave criada sozinha em `dados/.segredo_sessao`. Apagar essa chave derruba todos os logins.
- Depois de 5 senhas erradas seguidas, o mesmo usuário fica bloqueado por 5 minutos naquele computador.
- Logins, senhas recusadas e alterações de usuários ficam em `logs/acessos.log`. As alterações na classificação registram quem fez, em `logs/cadastro.log`.

**Primeiro superusuário e recuperação de acesso.** O superusuário **andre** já foi criado. Em outra instalação, sem o `dados/usuarios.json`, há dois caminhos:
- Preencha `SUPERUSUARIO` e `SUPERUSUARIO_SENHA` no `.env` e suba o painel uma vez. O usuário é criado, e depois a senha deve ser apagada do `.env`. Ela só é lida quando o arquivo de usuários ainda não existe.
- Ou rode `python app.py --novo-superusuario`, que pede usuário e senha no terminal. Serve também para quem perdeu a senha do superusuário: o comando redefine a senha.

Ao copiar o painel para o servidor, leve o `dados/usuarios.json` junto para manter os mesmos usuários.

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

**3. Reinicie o painel.** Feche a janela do `Abrir Painel.bat` e abra de novo. No servidor, rode o `servidor\instalar.bat` de novo (ele reinicia o painel) ou reinicie o computador.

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
| **Classificação das contas** (Configuração) | Classifica as contas contábeis do SISMOURA: plano de contas, classificação, grupo e fora do gerencial. Também importa e exporta a classificação. Veja abaixo. Quem tem o perfil *Só consulta* vê a classificação, mas não altera. |
| **Usuários** (Configuração) | Só para o superusuário: cadastro de quem pode entrar no painel. Veja *Login e usuários*. |

Clicar numa conta, num fornecedor, num grupo ou num mês abre a aba **Pagamentos** já filtrada.

O botão **‹** ao lado do nome, no menu lateral, **recolhe o menu**: ficam só os ícones, e o nome de cada aba aparece ao passar o mouse. O painel lembra a escolha.

## Classificação das contas

As contas contábeis **não são criadas no painel**: elas vêm do SISMOURA da unidade (tabela `Conta_Contabil`, as que aceitam lançamento a pagar e as que já têm títulos). A aba **Classificação das contas** (no fim do menu, em *Configuração*) só guarda, para cada conta do banco, como ela entra no painel.

- **Situações:** **Classificada**, **Sem plano** (classificada, mas sem plano de contas), **Não classificada** (existe no SISMOURA e ainda não tem classificação) e **Não existe nesta unidade** (classificada, mas a conta não existe no banco da unidade escolhida). Esta última fica escondida quando a aba abre; tire o filtro "Situação" para vê-la.
- **Mudar rápido:** troque o **plano de contas**, a **classificação** ou a marcação **fora do gerencial** direto na tabela. Grava na hora, e todas as abas se atualizam sem consultar o banco de novo.
- **Classificar tudo:** clique na linha para abrir a janela da conta. O nome e o código vêm do SISMOURA e não mudam. Nela você escolhe o plano, a classificação, o grupo, o orçamento, "para relatório do CD" e "para relatório geral". **Limpar classificação** apaga só a classificação (pede um segundo clique). A conta continua no SISMOURA.
- **Listas de valores:** classificação, grupo, orçamento, relatório do CD e relatório geral mostram os valores que já existem e quantas contas usam cada um. Digite para filtrar. Se o valor não existir, aparece **Criar "…"**: ao salvar, ele entra na lista e fica disponível nas próximas vezes. Maiúsculas e acentos diferentes não criam um valor repetido, porque vale a grafia que já está na lista. Um valor que nenhuma conta usa pode sair da lista pelo **×**.
- **Atualizar do SISMOURA:** busca de novo as contas do banco, por exemplo depois de criar uma conta contábil no SISMOURA.
- **Para classificar:** o cartão e o link "Classificar agora" do aviso amarelo filtram as contas não classificadas ou sem plano que têm valor pago no período ou em aberto. Os outros cartões filtram por plano, "não classificadas", "fora do gerencial" e "de outras unidades".
- **Exportar Excel / Exportar JSON:** baixam a classificação inteira. O JSON leva também as listas de valores. O Excel tem as mesmas colunas da antiga planilha (PAGAMENTOS, GRUPO, PLANO DE CONTAS, CLASSIFICAÇÃO, ORÇAMENTO, PARA RELATÓRIO DO CD e PARA RELATÓRIO GERAL), mais FORA DO GERENCIAL. Por isso também serve para atualizar a planilha do *Relatório gerencial HTML*.
- **Importar:** aceita o `.json` ou o `.xlsx` exportados e também a planilha antiga. Antes de gravar, mostra quantas contas serão incluídas, alteradas e removidas.
  - **Mesclar:** atualiza e inclui as contas do arquivo e mantém as outras. As colunas que o arquivo não tem não mudam.
  - **Substituir tudo:** a classificação fica igual ao arquivo.
  - Um plano que não seja custo variável, custo fixo ou ativo deixa a conta sem plano, e a prévia avisa.

A classificação vale para todas as unidades, porque as contas têm o mesmo nome em todos os bancos (o código pode mudar de uma unidade para outra; por isso a ligação é pelo nome).

**Segurança dos dados do cadastro**
- Antes de cada importação, e na primeira alteração de cada dia, o cadastro é copiado para `dados/backups/classificacao_AAAA-MM-DD_HHMMSS.json`. Para voltar atrás, importe um backup com **Substituir tudo**, ou copie o arquivo de volta para `dados/classificacao.json`.
- Cada alteração fica registrada em `logs/cadastro.log`, com data, usuário, IP e o que mudou.
- Só o superusuário e o perfil *Classifica contas* podem alterar ou importar. O perfil *Só consulta* vê e exporta.
- O arquivo é gravado de uma vez (temporário + troca), então nunca fica pela metade. Se alguém editar o JSON na mão, o painel relê sozinho.

**De onde veio o cadastro:** na primeira vez que o painel subiu, o JSON foi criado a partir da planilha `dados/classificação_pagamentos.xlsx` (454 contas). As contas de `CONTAS_FORA` do `.env` foram marcadas como fora do gerencial (13 contas). A planilha não é mais usada e pode ser apagada.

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
- **Conta sem plano:** uma conta sem plano no cadastro (ou fora dele) entra como **NÃO CLASSIFICADO**. Ela aparece em *Todos*, e um aviso amarelo lista essas contas, com o link **Classificar agora**.
- **Contas fora do gerencial:** as contas marcadas como **fora do gerencial** no cadastro (empréstimos, compra de imóvel, distribuição de sócios...) ficam escondidas. A chave **Incluir contas fora do gerencial** mostra essas contas.

## Ajustes no `.env`

| Variável | Para que serve | Padrão |
| --- | --- | --- |
| `PORT` | Porta do sistema | 3017 |
| `LOJAS` | Unidades exibidas (veja acima) | `moradadosol` |
| `ARQUIVO_CONTAS` | Arquivo do cadastro de contas | `dados/classificacao.json` |
| `SUPERUSUARIO` / `SUPERUSUARIO_SENHA` | Só quando `dados/usuarios.json` não existe: cria o primeiro superusuário. Apague a senha depois | vazios |
| `SESSAO_HORAS` | Por quanto tempo o login vale | 12 |
| `SEGREDO_SESSAO` | Chave que assina o cookie de login | criada em `dados/.segredo_sessao` |
| `ARQUIVO_USUARIOS` | Arquivo dos usuários | `dados/usuarios.json` |
| `CONTAS_FORA` | Só ao criar o cadastro pela primeira vez: contas fora do gerencial, separadas por `;` | lista do Relatório gerencial |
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
backend/cadastro.py       cadastro das contas: leitura, gravação, importação e exportação
backend/usuarios.py       usuários, perfis, login e senhas (hash)
backend/exportar.py       geração do .xlsx das tabelas
dados/classificacao.json  cadastro das contas contábeis (backups em dados/backups/)
dados/usuarios.json       usuários do painel (fora do git; só hash das senhas)
logs/cadastro.log         registro das alterações do cadastro
logs/acessos.log          logins, senhas recusadas e alterações de usuários
web/                      página (HTML, CSS e JS). É a única pasta entregue ao navegador
web/js/cadastro.js        aba Classificação das contas
web/js/usuarios.js        aba Usuários e troca da própria senha
web/login.html, js/login.js  tela de login
servidor/                 scripts de publicação no servidor Windows (instalar.bat, desinstalar.bat)
```

## Segurança

- Todas as telas e rotas exigem login, menos a própria tela de login. Pedidos que alteram dados só são aceitos quando vêm do próprio painel (cookie SameSite e conferência da origem).
- Só a pasta `web/` é servida. O `.env`, o cadastro, os usuários e o código respondem 404 (o cadastro sai só pelas rotas de exportação).
- As mensagens de erro mostram só o motivo resumido, sem servidor, banco ou usuário.
- O painel usa http, sem criptografia. Mantenha-o só na rede interna (regra 5 das orientações).
