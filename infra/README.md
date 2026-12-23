# Migração para a Hostinger — passo a passo

Tirar o BRID-SYSTEM da Vercel + Supabase Cloud e rodá-lo no VPS, **seguindo o
padrão que o servidor já tem** (o do Gerador de Propostas, migrado em julho):
usuário `deployer`, código em `/var/local/apps`, tudo em Docker, **nginx do
host como proxy** com certbot, deploy por `git pull` e `docker compose up`.

## A diferença para a migração de julho

Lá o Supabase foi **substituído**: autenticação própria, SQL direto. Aqui ele é
**auto-hospedado**, no mesmo servidor. O motivo é o tamanho do que depende dele:
o Gerador tinha duas tabelas e meia dúzia de rotas; o BRID-SYSTEM usa
`@supabase/ssr` para sessão, PostgREST em dezenas de rotas, `rpc()`, políticas
RLS em toda tabela `gp_*` e Storage. Reescrever isso é trabalho de semanas, com
risco justamente no controle de acesso a dado fiscal.

Auto-hospedar não custa licença e atende ao que foi pedido — Postgres em
container, backend em container, nginx fora. Se a decisão for substituir
também aqui, este roteiro não serve e o trabalho é outro.

## O que mudou nesta pasta, e por quê

A primeira versão trazia um Supabase "enxuto" montado à mão. **Conferido
contra o compose oficial, ele não subiria**: faltavam oito scripts de
inicialização do banco (os papéis nasciam sem senha, e Auth e PostgREST não
conectariam), o gateway oficial deixou de ser o Kong, e uma opção do Postgres
usada ali não existe. Nunca tinha sido executado.

Agora o Supabase vem do **diretório oficial, fixado num commit**, e daqui saem
só os ajustes nossos:

| Arquivo | O quê |
|---|---|
| `app/docker-compose.yml` | o app, plugado na rede do Supabase |
| `app/.env.example` | as três variáveis próprias do app |
| `supabase/docker-compose.brid.yml` | portas presas ao localhost e memória do Postgres |
| `nginx/brid-app.conf`, `nginx/brid-api.conf` | os dois vhosts |
| `nginx/brid-unico.conf`, `nginx/brid-limites.conf` | app e API no mesmo nome, quando só há um |
| `app/compose.sh` | o `docker compose` do app com os argumentos certos |
| `aplicar-esquema.sh` | aplica os SQL na ordem, de dentro do servidor, uma vez cada |

**Executado no servidor em 23/12/2026.** O Supabase oficial subiu de
primeira, com os onze serviços saudáveis; a imagem do app construiu em dois
minutos e meio. O que o primeiro boot corrigiu do lado de cá está incorporado
nesta pasta, e vale conhecer porque são os erros que a validação local não
pega:

- a ordem dos SQL tinha dois arquivos de fora que criavam tabela;
- as políticas das tabelas `gp_*` existiam e não valiam, porque num banco
  novo a RLS nasce desligada — e `gp_profiles` não tinha política nenhuma;
- a sequência de SQL não pode ser reaplicada inteira, então passou a haver
  registro do que já entrou;
- a porta 5433 do servidor já era do banco de outro sistema;
- o `.env` do Supabase define `COMPOSE_FILE`, que vazava para o compose do app.

---

## Fase 0 — Antes de tocar no servidor

**0.1 Decida de onde vêm os dados.** O banco que a aplicação usa hoje está no ar. Abra o dashboard do SADA em produção: se
mostrar números, **exporte em vez de recomeçar** (fase 7). Começar limpo perde
as safras de 1995 a 2022, os arquivos do Storage, as contas de usuário e tudo
o que foi corrigido direto no banco — mapas DE/PARA, regras tributárias,
vínculos de cliente.

**0.2 Mescle o que está pendente** na `main`: as branches `middleware-prazo` e
`migracao-ferramentas`. O servidor vai fazer `git pull` dela.

**0.3 Aponte o DNS.** Dois registros A para o IP do servidor:

```
app.seudominio.com.br   A   <IP>
api.seudominio.com.br   A   <IP>
```

São duas origens de propósito: o navegador fala com a **API** do Supabase em
uma e com o **app** na outra. Sem domínio dá para testar por IP (fase 4), mas
login de verdade pede HTTPS.

---

## Fase 1 — Conferir o servidor

```bash
ssh hostinger-01-deployer
free -h && nproc && df -h /var/local
docker --version && docker compose version
```

**Mínimo realista: 8 GB de RAM e 4 vCPU.** O Supabase completo ocupa de 2 a
3 GB parado, o Postgres quer mais uns 2 a 4 GB com a base do SADA, e o `next
build` deste projeto usa perto de 2 GB enquanto roda. Com 4 GB o build derruba
alguma coisa. O KVM 4 (16 GB) comporta com folga.

Se o Gerador de Propostas roda na mesma máquina, ele continua onde está — a
porta 5000 é dele e não é usada aqui.

Clone o repositório no padrão do servidor (deploy key própria, sem escrita,
`Host` dedicado no `~/.ssh/config` do `deployer`):

```bash
git clone git@github.com-brid-system:YannHayafugi/BRID-SYSTEM.git /var/local/apps/BRID-SYSTEM
```

---

## Fase 2 — Subir o Supabase

```bash
cd /var/local/apps
git clone --filter=blob:none --no-checkout https://github.com/supabase/supabase supabase-src
cd supabase-src
git sparse-checkout set docker
git checkout 9a003b4ac08434d9b2cdce9d024ebf3785f653ca
cp -r docker /var/local/apps/supabase
cd /var/local/apps/supabase
cp .env.example .env
```

O commit fixado é o de 21/12/2026, contra o qual os ajustes desta pasta foram
conferidos. Atualizar depois é escolher outro commit e reler o que mudou.

**Gere os segredos no próprio servidor** — eles não passam por chat, e-mail nem
pela máquina de ninguém:

```bash
sh utils/generate-keys.sh
sh utils/add-new-auth-keys.sh
```

O segundo script cria `SUPABASE_PUBLISHABLE_KEY` e `SUPABASE_SECRET_KEY`, que
são exatamente os nomes que o app lê.

Edite o `.env` (`nano .env`) nestas linhas:

```
SUPABASE_PUBLIC_URL=https://api.seudominio.com.br
API_EXTERNAL_URL=https://api.seudominio.com.br/auth/v1
SITE_URL=https://app.seudominio.com.br
DISABLE_SIGNUP=true
ENABLE_EMAIL_AUTOCONFIRM=true
COMPOSE_FILE=docker-compose.yml:docker-compose.brid.yml
```

`DISABLE_SIGNUP=true` porque as contas são criadas por quem administra — com
cadastro aberto, qualquer pessoa criaria conta. `ENABLE_EMAIL_AUTOCONFIRM`
porque ainda não há SMTP; sem ele o usuário criado nunca confirmaria o e-mail.

Traga o nosso ajuste e suba:

```bash
cp /var/local/apps/BRID-SYSTEM/infra/supabase/docker-compose.brid.yml .
chmod 600 .env
docker compose pull
docker compose up -d
docker compose ps
```

Todos os serviços devem chegar a `healthy` em um ou dois minutos. Se algum
ficar reiniciando: `docker compose logs --tail 50 <serviço>`.

---

## Fase 3 — Esquema

```bash
cd /var/local/apps/BRID-SYSTEM
bash infra/aplicar-esquema.sh          # mostra os passos, sem executar
bash infra/aplicar-esquema.sh --sim    # aplica
```

**Não aplique à mão.** A ordem importa e vive em `supabase/ORDEM.txt`.

**Cada arquivo roda uma vez.** O que entrou fica anotado na tabela
`public.brid_migracao` e é pulado na execução seguinte; só os marcados com
`sempre:` rodam toda vez. Não é capricho: os arquivos de base recriam como
view o que um arquivo posterior converte em materialized view, e reaplicar a
sequência inteira quebra no primeiro passo.

Quatro arquivos merecem saber que existem:

- `recriar-schema.sql` — a partida de um banco vazio. É o único que cria
  `gp_oficios`, `gp_feedbacks`, `gp_solicitacoes_exclusao` e o bucket do
  Storage. Essas três tabelas foram **reconstruídas a partir do código**: o
  DDL original nunca esteve no repositório.
- `gp-rls-ligar.sql` e `gp-profiles-politicas.sql` — sem eles as políticas
  das tabelas `gp_*` não valem, e ninguém consegue ler o próprio perfil.

- `gp-profiles-superadmin.sql` — duas colunas que o código lê em toda
  requisição e que só existiam no banco antigo, criadas à mão no painel. Sem
  elas, toda rota do SADA responderia "Sessão expirada".
- `zz-permissoes.sql` — o Supabase auto-hospedado **revoga** os privilégios
  padrão que o Cloud antigo concedia. Sem este arquivo o servidor receberia
  "permission denied" em toda tabela. A regra dele é menor privilégio: o
  servidor acessa tudo, o usuário logado só as tabelas `gp_*` com RLS, e o
  anônimo nada.

O script mostra qualquer `WARNING`. Se disser que alguma tabela `gp_*` ficou
fechada por não ter RLS, é para corrigir, não para ignorar.

---

## Fase 4 — O app

```bash
cd /var/local/apps/BRID-SYSTEM/infra/app
cp .env.example .env && nano .env     # API_URL e ANTHROPIC_API_KEY
chmod 600 .env

bash compose.sh up -d --build
```

Use sempre o `compose.sh`, não o `docker compose` direto. Ele lê as chaves do
`.env` do Supabase (segredo em um lugar só, sem cópia) e passa o `-f` que
impede a variável `COMPOSE_FILE` de lá de vazar para cá.

O build leva alguns minutos. Confira:

```bash
curl -s http://127.0.0.1:5100/api/saude
```

**Sem DNS ainda?** Ponha `APP_BIND=0.0.0.0:5100` no `.env` e abra
`http://<IP>:5100`. A landing e o `/login` abrem; o login em si só funciona
quando a API tiver endereço público — volte ao localhost depois.

---

## Fase 5 — nginx e HTTPS

```bash
cd /var/local/apps/BRID-SYSTEM/infra/nginx
sudo cp brid-app.conf brid-api.conf /etc/nginx/sites-available/
sudo sed -i 's/app.SEUDOMINIO/app.seudominio.com.br/' /etc/nginx/sites-available/brid-app.conf
sudo sed -i 's/api.SEUDOMINIO/api.seudominio.com.br/' /etc/nginx/sites-available/brid-api.conf
sudo ln -s /etc/nginx/sites-available/brid-app.conf /etc/nginx/sites-enabled/
sudo ln -s /etc/nginx/sites-available/brid-api.conf /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d app.seudominio.com.br -d api.seudominio.com.br
```

**Só um nome apontando para o servidor?** Use `brid-unico.conf` no lugar dos
dois: app e API atendem no mesmo nome, e o que separa é o caminho. O passo a
passo está no cabeçalho do arquivo. Nesse arranjo `API_URL` é o próprio
endereço do app (`https://nome`), sem `/api` nem porta.

O vhost da API só deixa passar `/auth/v1`, `/rest/v1` e `/storage/v1`. O
Studio — o painel de administração do banco — **não fica na internet**; abre
por túnel:

```bash
ssh -L 8000:127.0.0.1:8000 hostinger-01-deployer
```

e então `http://localhost:8000` no navegador, com o usuário e a senha do
painel que estão no `.env` do Supabase.

---

## Fase 6 — Primeiro usuário

Com o cadastro fechado, a primeira conta nasce pelo Studio (túnel acima):
**Authentication → Users → Add user**. A senha você digita lá.

A conta nasce **inativa** — `gp_profiles.ativo` é `false` por padrão. Libere no
SQL Editor do Studio, trocando o e-mail:

```sql
update public.gp_profiles
   set ativo = true, perfil = 'admin',
       is_superadmin = true, pode_ver_sada = true
 where email = 'voce@seudominio.com.br';
```

Os próximos usuários o superadmin cria pela própria tela de administração.

---

## Fase 7 — Dados

**Exportando do Supabase atual** (o caminho preferido). No painel do projeto,
em *Connect*, copie a connection string direta e guarde numa variável — sem
digitá-la em linha de comando, onde ficaria no histórico:

```bash
read -rs ORIGEM && export ORIGEM       # cole a connection string e Enter
cd /var/local/apps/supabase
docker compose exec -T -e ORIGEM db \
  sh -c 'pg_dump "$ORIGEM" --data-only --schema=public --no-owner --no-privileges -Fc' \
  > /var/local/apps/brid-dados.dump
docker compose exec -T db \
  pg_restore -U postgres -d postgres --data-only --disable-triggers \
  < /var/local/apps/brid-dados.dump
unset ORIGEM
```

Só os **dados** do schema `public`: o esquema já entrou na fase 3, e as
permissões são as do `zz-permissoes.sql`, não as antigas. Depois:

```bash
docker compose exec db psql -U postgres -d postgres -c "select public.sada_refresh_mvs()"
```

Usuários (`auth.users`) e arquivos do Storage são migrações à parte — senha
não se exporta em texto, então ou se migra a tabela de autenticação inteira,
ou as contas são recriadas. Poucos usuários: recrie.

**Sem de onde exportar:** reimporte pelas telas do SADA — DE/PARA, dívida
ativa, lançamentos, recebimentos.

---

## Fase 8 — Virada e rotina

1. Teste tudo no domínio novo com a Vercel ainda no ar.
2. Só então mude o que apontava para a Vercel.
3. Mantenha a Vercel uma semana como rede de segurança.

**Backup** — era pendência também do Gerador de Propostas. Cron do `deployer`:

```
15 3 * * * cd /var/local/apps/supabase && docker compose exec -T db pg_dump -U postgres -Fc postgres > /var/local/backups/brid-$(date +\%F).dump && rclone copy /var/local/backups remoto:brid-backups --max-age 2d
```

O `rclone` já está instalado, com a configuração ainda vazia. Backup no mesmo
disco não protege de nada, e **backup que nunca foi restaurado não é backup** —
restaure um, uma vez, num banco de teste.

**Deploy de versão nova:**

```bash
cd /var/local/apps/BRID-SYSTEM && git pull
bash infra/aplicar-esquema.sh --sim
bash infra/app/compose.sh up -d --build
```

---

## O que piora, e é honesto dizer

- **Um servidor só.** Caiu o VPS, caiu tudo — e passam a morar nele dois
  sistemas da empresa.
- **A operação é sua.** Atualização de segurança, certificado, backup e
  restauração deixam de ser de terceiro.
- **Sem recuperação a qualquer instante.** Com `pg_dump` diário, a perda
  máxima é de um dia.
- **Recuperação de senha depende de SMTP.** Até configurar, troca de senha é
  feita por quem administra.
- **O Supabase auto-hospedado muda.** O compose oficial trocou de gateway entre
  outubro e dezembro. Por isso o commit é fixado, e atualizar é ato deliberado.
