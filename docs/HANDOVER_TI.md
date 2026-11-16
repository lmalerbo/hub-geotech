# Guia de Transição e Handover para a Equipe de TI

Este documento reúne todas as informações técnicas e operacionais necessárias para que a equipe de Tecnologia da Informação (TI) assuma a governança, manutenção e sustentação do ecossistema **Hub Geotech**.

---

## 1. Visão Geral e Infraestrutura

O Hub Geotech centraliza processos agrícolas críticos. Sua infraestrutura é composta por 4 pilares:

| Pilar | Provedor / Local | Função | Dependência / Conta Atual |
|---|---|---|---|
| **Frontend Web** | GitHub Pages | Interface web utilizada pelos operadores | Repositório `lmalerbo/hub-geotech` |
| **Banco de Dados & Auth** | Supabase (Cloud) | PostgreSQL com PostGIS, autenticação e schema `hub` | Projeto `dpvsivypabmvmrrpgmhc` |
| **Worker & Storage de Arquivos** | Cloudflare Workers + GitHub Releases | Proxy de arquivos grandes e repositório de binários (.dwg/.zip) | Cloudflare `leonardo-malerbo` e repo `hub-geotech-arquivos` |
| **Rotinas On-Premise** | Servidor Geo (Windows) | Ingestão diária de bases da usina e processamento de voos | Usuário `geotecnologia` na máquina Windows local |

---

## 2. Inventário de Contas e Ações de Migração

Atualmente, alguns serviços estão vinculados a contas individuais. É prioritário transferi-los para as contas institucionais do TI:

### 2.1 Repositórios GitHub
- **Repositório do Código:** `lmalerbo/hub-geotech` (Público)
- **Repositório de Arquivos:** `lmalerbo/hub-geotech-arquivos` (Público / Releases de binários)
- **Ação recomendada:** Transferir a posse dos repositórios para a Organização oficial do GitHub da Usina.
- **Impacto no Deploy:**
  - Se a URL do GitHub Pages mudar, atualizar a variável `ORIGENS` no Cloudflare Worker (`wrangler.toml`).
  - Atualizar os links de clone no servidor Geo.

### 2.2 Projeto Supabase
- **Projeto Atual:** `dpvsivypabmvmrrpgmhc` (Região: South America / São Paulo).
- **Opção A (Recomendada):** Transferir a propriedade da organização/projeto Supabase para a conta corporativa de TI (via *Project Settings -> General -> Transfer Project*).
- **Opção B (Recriação):** Executar o script interativo `setup-hub-supabase.sh` para recriar o projeto e aplicar a sequência ordenada de migrações em `supabase/migrations/`.

### 2.3 Cloudflare Workers
- **Worker Atual:** `hub-geotech-arquivos` (`worker/arquivos.js`).
- **Ação:** Provisionar o worker sob a conta Cloudflare da empresa utilizando o script `setup-worker-arquivos.sh` ou via `wrangler deploy`.
- **Variáveis obrigatórias no Worker:**
  - `SUPABASE_URL`: URL do projeto Supabase.
  - `SUPABASE_ANON_KEY`: Chave anônima pública.
  - `GH_REPO`: Nome do repositório de arquivos (ex: `organizacao/hub-geotech-arquivos`).
  - `ORIGENS`: Domínios autorizados para CORS (separados por vírgula).
  - `GH_TOKEN` *(Secret)*: Token do GitHub com permissão de gravação nas releases.
  - `INDICADORES_TOKEN` *(Secret)*: Token de autenticação para indicadores semanais.

---

## 3. Gestão de Credenciais e Rotação

As credenciais do ambiente de produção ficam no arquivo `hub-geotech-supabase.env` (que **nunca** deve ser versionado no Git). O arquivo `hub-geotech-supabase.env.example` serve de guia.

### ⚠️ Matriz de Credenciais Críticas

| Variável | Onde está configurada | Permissões / Risco | Rotação Recomendada |
|---|---|---|---|
| `DB_PASSWORD` | Servidor Geo / `.env` | Acesso direto `postgres` | Alterar no painel Supabase -> Database Settings |
| `SUPABASE_SERVICE_ROLE_KEY` | Servidor Geo / `.env` | **Acesso Total:** Bypassa todas as políticas de segurança RLS | Rotacionar em API Settings do Supabase |
| `GH_TOKEN` | Servidor Geo e Cloudflare Worker (Secret) | Escrita em Releases do repositório de arquivos | Criar Fine-grained PAT sob conta de serviço corporativa |
| `HUB_INTEGRACAO_TOKEN` | Servidor Geo e Supabase Edge Functions | Comunicação segura entre Hub e GeoMap | Gerar novo hash aleatório seguro de 32+ caracteres |
| `GEOMAP_DATABASE_URL` | Servidor Geo (`.env`) | Leitura no banco PostgreSQL do GeoMap | Atualizar caso as credenciais do GeoMap mudem |

---

## 4. Servidor On-Premise (Servidor Geo)

### 4.1 Localização e Acesso
- **Ambiente:** Servidor Windows dedicado ao setor de Geotecnologia.
- **Usuário de Execução:** `geotecnologia` (as tarefas são configuradas no Agendador de Tarefas do Windows para executar com este usuário logado).
- **Diretório do Projeto:** `$HOME\hub-geotech` (ou `C:\Users\geotecnologia\hub-geotech`).

### 4.2 Tarefas Agendadas no Windows
O arquivo [agendamento/README.md](file:///C:/Users/lmalerbo/Documents/GitHub/hub-geotech/agendamento/README.md) detalha cada rotina:

1. **`Hub Geotech - Rodada diaria`** (Diariamente às 07:00):
   - Executa `agendamento\rodar_diario.cmd`.
   - Realiza `git pull --ff-only` automático, atualiza dependências e executa `ingestao/rodar_diario.py`.
   - Log: `agendamento\logs\diario.log`.
2. **`Hub Geotech - Voos Linhas de Colheita`** (A cada 1 hora):
   - Executa `agendamento\voos_linhas_colheita.cmd`.
   - Consulta talhões com porte de colheita e agenda voos de acompanhamento via API do GeoMap.
3. **`Hub Geotech - Agente Drone`** (A cada 10 minutos):
   - Executa `agendamento\drone_agente.cmd`.
   - Processa a fila de projetos de drone solicitados, gerando os polígonos e PDFs.

### 4.3 Checklist de Monitoramento
- **Status da Rodada:** Se o card "Dados atualizados" no Dashboard web ficar vermelho, significa que a rodada diária não concluiu nas últimas 26 horas.
- **Firewall / FortiGate:** Caso o script falhe por falta de conexão, verificar se a sessão web no portal do FortiGate expirou na máquina do servidor.

---

## 5. Status do Código e Branches

Todas as branches locais estão sincronizadas no GitHub (`origin`). A situação atual de cada uma é:

| Branch | Status | Descrição e Orientação para o TI |
|---|---|---|
| **`main`** | **Produção Ativa** | Código estável, 100% testado (138 testes JS e 470 testes Python passando). É a versão publicada no GitHub Pages. |
| `paralelismo` | Em Desenvolvimento | Módulo de leitura de pen-drives de tratores (.jdl e GS3) e análise de paralelismo no navegador via Pyodide. Etapas P0 a P5a prontas. Manter guardada para retomada futura. |
| `base-op` | Suporte / Legado | Scripts originais de paralelismo e decodificação GPS utilizados como base conceitual. Manter como histórico. |
| `colheitabilidade` | Especificação | Documento de design (`2026-11-10-colheitabilidade-design.md`) para futura esteira de linhas de colheita. |
| `editor-geometrias` | Planejamento | Especificação do futuro editor vetorial web de talhões. |

---

## 6. Procedimentos de Suporte e Diagnóstico Rápido

### Testar a suíte completa localmente
```powershell
# No PowerShell do repositório:
node --test $(Get-ChildItem -Recurse -Filter "*.test.js" | Select-Object -ExpandProperty FullName)
python -m pytest -q -p no:cacheprovider
```

### Conferir se as Edge Functions estão ativas
```powershell
supabase functions list --project-ref dpvsivypabmvmrrpgmhc
```

### Forçar a execução da rodada diária para conferência
```powershell
cd C:\Users\geotecnologia\hub-geotech
.\agendamento\rodar_diario.cmd
Get-Content agendamento\logs\diario.log -Tail 30 -Encoding UTF8
```
