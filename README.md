# Hub Geotech

Sistema integrado de geotecnologia e inteligência operacional agrícola da Usina da Pedra. Centraliza projetos de plantio, preparo de solo, colheita, conservação de solo, mapeamento aéreo com drones, mapas de aplicação/corretivos e apresentações gerenciais.

---

## 🏛️ Arquitetura do Sistema

O Hub Geotech foi projetado com uma arquitetura desacoplada, sem necessidade de servidores web pesados ou compilação complexa:

```mermaid
flowchart TD
    subgraph Frontend["Frontend (GitHub Pages)"]
        SPA["App Web (HTML / CSS / JS Puro)\nMapLibre GL + Pyodide"]
    end

    subgraph BackendCloud["Infraestrutura em Nuvem"]
        DB[("Supabase (Postgres + PostGIS)\nSchema 'hub' + RLS")]
        EdgeFn["Edge Function 'contas'\n(Gestão de Usuários)"]
        CFWorker["Cloudflare Worker\n(hub-geotech-arquivos)"]
        GHReleases[("GitHub Releases\n(Repositório de Arquivos .dwg / .zip / .pdf)")]
    end

    subgraph ServidorLocal["Servidor Geo (Windows On-Premise)"]
        CronDiario["Rodada Diária (07:00)\nIngestão Base / PlanAgri"]
        CronColheita["Linhas de Colheita (Horário)\nRegra B / Integração GeoMap"]
        AgenteDrone["Agente Drone (A cada 10 min)\nProcessamento de Fila"]
    end

    SPA -->|Autenticação & Dados| DB
    SPA -->|Gestão de Usuários| EdgeFn
    SPA -->|Upload/Download de Arquivos| CFWorker
    CFWorker -->|Armazenamento Seguro| GHReleases
    CFWorker -->|Validação de Tokens & RPC| DB
    ServidorLocal -->|Sincronização & Processamento| DB
    ServidorLocal -->|Upload de Pacotes| GHReleases
```

### Principais Componentes

1. **Frontend (`app/`)**: Aplicação SPA em JavaScript nativo (ES2020), CSS moderno e HTML5. Sem frameworks pesados (Node buildless). Para computação geográfica e geração de PDFs no cliente, utiliza **Pyodide** (Python compilado para WebAssembly).
2. **Banco de Dados (`supabase/`)**: PostgreSQL hospedado no Supabase, extensões PostGIS ativas, schema de aplicação isolado em `hub` com segurança por linha (RLS - Row Level Security).
3. **Worker de Arquivos (`worker/`)**: Cloudflare Worker que gerencia upload de arquivos pesados (.dwg, .zip, .pdf) diretamente nas Releases do repositório `hub-geotech-arquivos`, contornando limitações de tamanho e provendo proxy seguro com controle de CORS.
4. **Agendamento On-Premise (`agendamento/` e `ingestao/`)**: Scripts Python agendados no Servidor Geo (Windows) da usina que consom bases corporativas (FME / PLANAGRI / ICOL / Shapefiles de rede) e alimentam o Hub.
5. **Módulo Drone (`drone/`)**: Agente autônomo Python que monitora a fila de solicitações de voos, gera os contornos, zonas de amortecimento (buffers), arquivos de aplicação e mapas em PDF.

---

## 📁 Estrutura do Repositório

```text
hub-geotech/
├── .github/workflows/    # CI/CD: Testes automáticos e deploy no GitHub Pages
├── agendamento/          # Scripts .cmd e instruções do Agendador de Tarefas do Windows
├── app/                  # Frontend estático publicado no Pages (telas, estilos, scripts)
│   ├── py/               # Scripts Python executados no navegador via Pyodide
│   └── *.html, *.js      # Telas (index, portal, corretivos, drone, apresentacao, etc.)
├── docs/                 # Documentações, manuais operacionais e runbooks
├── drone/                # Agente de processamento de voos de drone e geração de pacotes
├── ingestao/             # Scripts de ingestão diária (Base Fazendas, PlanAgri, etc.)
├── mapas/                # Lógica em Python de mapas de aplicação e corretivos
├── supabase/
│   ├── functions/        # Supabase Edge Functions (ex: 'contas' para login único)
│   └── migrations/       # Histórico de 34 migrações SQL versionadas
├── tests/                # Suíte de testes automatizados (pytest e node --test)
├── worker/               # Código do Cloudflare Worker (arquivos.js)
├── hub-geotech-supabase.env.example  # Modelo de variáveis de ambiente
└── wrangler.toml         # Configuração do Cloudflare Worker
```

---

## 🚀 Como Executar Localmente

### Pré-requisitos
- **Node.js** v20+ (para testes de frontend)
- **Python** 3.12+ (para ingestão, testes e módulos de mapas)
- Git

### 1. Configuração de Ambiente
Copie o modelo de variáveis de ambiente e preencha com as credenciais:
```bash
cp hub-geotech-supabase.env.example hub-geotech-supabase.env
```

### 2. Rodando o Frontend
Como o frontend é estático, qualquer servidor HTTP local atende:
```bash
# Exemplo com Python:
cd app
python -m http.server 8765
```
Acesse no navegador: `http://127.0.0.1:8765`.

---

## 🧪 Testes Automatizados

A suíte possui mais de 600 testes cobrindo regras de negócio, layout, segurança e isolamento SQL:

```bash
# Testes de JavaScript (Node nativo)
node --test tests/app/*.test.js tests/worker/*.test.js

# Testes de Python (pytest)
python -m pytest -q -p no:cacheprovider
```

No GitHub Actions, todo commit ou pull request dispara a suíte completa (`.github/workflows/testes.yml`). Caso passe, a publicação é realizada no GitHub Pages automaticamente.

---

## 🔄 Procedimentos para o TI (Handover)

Para detalhes completos de transferência de contas, rotação de chaves e governança operacional, consulte:
👉 [**Guia de Transição e Handover para o TI**](docs/HANDOVER_TI.md)
