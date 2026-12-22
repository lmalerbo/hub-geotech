-- Catação em um passo, banco: o envio da infestação carrega a marca "gerar ao terminar" e o agente, depois
-- de ler os arquivos, chama hub.drone_encadear_geracao para pedir a prévia sozinho (spec
-- docs/superpowers/specs/2026-12-10-catacao-um-passo-design.md, seção Banco).
-- O padrão false de p_gerar mantém o front e o agente atuais funcionando durante a publicação.

begin;

alter table hub.drone_envios add column if not exists gerar_ao_terminar boolean not null default false;
-- a prévia que esta substituiu (para o aviso "Substituiu a prévia de DD/MM HH:MM")
alter table hub.drone_geracoes add column if not exists substitui_geracao_id bigint references hub.drone_geracoes (id);

-- Duas sobrecargas deixariam a chamada do PostgREST sem p_gerar ambígua: troca a assinatura.
drop function if exists hub.drone_registrar_envio(int, text, int, bigint, text[]);
create function hub.drone_registrar_envio(p_cod_faz int, p_tipo text, p_classe_m int,
                                          p_solicitacao_id bigint, p_arquivos text[],
                                          p_gerar boolean default false)
returns bigint language plpgsql security definer set search_path = hub as $$
declare v_id bigint;
begin
  if not hub.pode_editar('drone') then
    raise exception 'Sem permissão para enviar arquivos do Drone';
  end if;
  if coalesce(array_length(p_arquivos, 1), 0) = 0 then
    raise exception 'Nenhum arquivo enviado';
  end if;
  if exists (select 1 from unnest(p_arquivos) a
              where a not like p_cod_faz || '/%' or a like '%..%' or a like '%?%' or a like '%#%') then
    raise exception 'Caminho de arquivo inválido (fora da pasta da fazenda %)', p_cod_faz;
  end if;
  if p_tipo = 'infestacao' and not exists (
       select 1 from hub.drone_solicitacoes where id = p_solicitacao_id and cod_faz = p_cod_faz and tipo = 'catacao') then
    raise exception 'A infestação precisa de uma solicitação de Catação desta fazenda';
  end if;
  insert into hub.drone_envios (cod_faz, tipo, classe_m, solicitacao_id, arquivos, enviado_por, gerar_ao_terminar)
  values (p_cod_faz, p_tipo, p_classe_m, p_solicitacao_id, p_arquivos, auth.uid(),
          coalesce(p_gerar, false) and p_tipo = 'infestacao')
  returning id into v_id;
  return v_id;
end $$;
revoke all on function hub.drone_registrar_envio(int, text, int, bigint, text[], boolean) from public, anon;
grant execute on function hub.drone_registrar_envio(int, text, int, bigint, text[], boolean) to authenticated, service_role;

-- Pede a prévia da Catação para um envio de infestação já lido. Só o agente (service_role) chama.
-- Idempotente pelo envio: reler o mesmo envio devolve a mesma geração.
create or replace function hub.drone_encadear_geracao(p_envio_id bigint)
returns bigint language plpgsql security definer set search_path = hub as $$
declare v_env hub.drone_envios; v_sol hub.drone_solicitacoes; v_inf bigint; v_id bigint; v_subst bigint;
begin
  select * into v_env from hub.drone_envios where id = p_envio_id for update;
  if v_env.id is null then
    raise exception 'Envio % não existe', p_envio_id;
  end if;
  if v_env.tipo <> 'infestacao' or not v_env.gerar_ao_terminar then
    raise exception 'O envio % não pediu para gerar a prévia ao terminar', p_envio_id;
  end if;
  select id into v_inf from hub.drone_infestacoes where envio_id = v_env.id order by id desc limit 1;
  if v_inf is null then
    raise exception 'A infestação do envio % ainda não foi gravada', p_envio_id;
  end if;

  select id into v_id from hub.drone_geracoes where infestacao_id = v_inf order by id desc limit 1;
  if v_id is not null then
    return v_id;                                   -- releitura do mesmo envio: mesma geração
  end if;

  select * into v_sol from hub.drone_solicitacoes where id = v_env.solicitacao_id for update;
  if v_sol.id is null then
    raise exception 'O envio % não tem solicitação', p_envio_id;
  end if;
  if v_sol.status in ('ok', 'cancelado') then
    raise exception 'Solicitação % já está encerrada', v_sol.id;
  end if;

  perform pg_advisory_xact_lock(hashtext('drone_geracao_' || v_sol.cod_faz || '_' || v_sol.tipo));
  if exists (select 1 from hub.drone_geracoes g join hub.drone_solicitacoes s on s.id = g.solicitacao_id
              where s.cod_faz = v_sol.cod_faz and s.tipo = v_sol.tipo
                and g.status = 'pronta' and g.publicar_pedido_em is not null and g.publicacao_erro is null) then
    raise exception 'A prévia aberta está sendo publicada. Espere terminar e envie o levantamento de novo.';
  end if;
  if exists (select 1 from hub.drone_geracoes g join hub.drone_solicitacoes s on s.id = g.solicitacao_id
              where s.cod_faz = v_sol.cod_faz and s.tipo = v_sol.tipo and g.status = 'processando') then
    raise exception 'Uma prévia está sendo gerada agora. Espere terminar e envie o levantamento de novo.';
  end if;

  -- o que sobrou aberto (fila, ou pronta sem publicação em andamento) é substituído por esta geração
  select max(g.id) filter (where g.status = 'pronta') into v_subst
    from hub.drone_geracoes g join hub.drone_solicitacoes s on s.id = g.solicitacao_id
   where s.cod_faz = v_sol.cod_faz and s.tipo = v_sol.tipo and g.status in ('fila', 'pronta');
  -- a guarda sobre a publicação cobre o pedido que chegar entre o exists acima e este update
  -- (drone_publicar_pedido trava só a linha da geração, não o advisory lock)
  update hub.drone_geracoes g set status = 'descartada'
    from hub.drone_solicitacoes s
   where s.id = g.solicitacao_id and s.cod_faz = v_sol.cod_faz and s.tipo = v_sol.tipo
     and g.status in ('fila', 'pronta')
     and not (g.publicar_pedido_em is not null and g.publicacao_erro is null);

  insert into hub.drone_geracoes (solicitacao_id, infestacao_id, pedido_por, substitui_geracao_id)
  values (v_sol.id, v_inf, v_env.enviado_por, v_subst) returning id into v_id;
  update hub.drone_solicitacoes
     set status = 'em_elaboracao', iniciado_em = coalesce(iniciado_em, now()),
         responsavel_id = coalesce(responsavel_id, v_env.enviado_por)
   where id = v_sol.id;
  return v_id;
end $$;
revoke all on function hub.drone_encadear_geracao(bigint) from public, anon, authenticated;
grant execute on function hub.drone_encadear_geracao(bigint) to service_role;

-- ── Travas: enquanto a infestação está sendo lida, o botão manual e a publicação esperam ──
-- Envio de infestação da solicitação em fila/processando há menos de 2 h (mais que isso é considerado
-- travado, mesma regra de drEnvioTravado no front) bloqueia gerar e publicar. A Normal não tem envio de
-- infestação, então não é afetada. Corpos de 20261008090000_drone_parte2.sql (nenhuma migration posterior
-- redefine estas duas funções), só com a checagem nova.
create or replace function hub.drone_pedir_geracao(p_solicitacao_id bigint, p_escopo jsonb default null)
returns bigint language plpgsql security definer set search_path = hub as $$
declare v_sol hub.drone_solicitacoes; v_id bigint; v_inf bigint; v_ruins int[]; v_it jsonb; v_env hub.drone_envios;
begin
  if not hub.pode_editar('drone') then
    raise exception 'Sem permissão para gerar projetos de drone';
  end if;
  select * into v_sol from hub.drone_solicitacoes where id = p_solicitacao_id for update;
  if v_sol.id is null then
    raise exception 'Solicitação % não existe', p_solicitacao_id;
  end if;
  if v_sol.status in ('ok', 'cancelado') then
    raise exception 'Solicitação % já está encerrada', p_solicitacao_id;
  end if;
  if exists (select 1 from hub.drone_envios e
              where e.solicitacao_id = v_sol.id and e.tipo = 'infestacao'
                and e.status in ('fila', 'processando') and e.enviado_em > now() - interval '2 hours') then
    raise exception 'Os arquivos de infestação ainda estão sendo lidos. Espere a leitura terminar.';
  end if;
  perform pg_advisory_xact_lock(hashtext('drone_geracao_' || v_sol.cod_faz || '_' || v_sol.tipo));
  if exists (select 1 from hub.drone_geracoes g join hub.drone_solicitacoes s on s.id = g.solicitacao_id
              where s.cod_faz = v_sol.cod_faz and s.tipo = v_sol.tipo and g.status in ('fila', 'processando', 'pronta')) then
    raise exception 'Já existe uma prévia aberta desta fazenda. Publique ou descarte antes de gerar outra.';
  end if;

  if v_sol.tipo = 'normal' then
    if p_escopo is null or (jsonb_array_length(coalesce(p_escopo->'incluir', '[]')) = 0
                            and jsonb_array_length(coalesce(p_escopo->'remover', '[]')) = 0) then
      raise exception 'Escolha ao menos um talhão para incluir, refazer ou remover';
    end if;
    select array_agg(i order by i) into v_ruins from (
      select (e->>'talhao')::int i from jsonb_array_elements(coalesce(p_escopo->'incluir', '[]')) e
      intersect
      select r::int from jsonb_array_elements_text(coalesce(p_escopo->'remover', '[]')) r) x;
    if v_ruins is not null then
      raise exception 'Talhões marcados para incluir e remover ao mesmo tempo: %', v_ruins;
    end if;
    select array_agg(x.i order by x.i) into v_ruins
      from (select (e->>'talhao')::int i from jsonb_array_elements(coalesce(p_escopo->'incluir', '[]')) e) x
     where not exists (select 1 from hub.talhao_geom g where g.cod_faz = v_sol.cod_faz and g.talhao_num = x.i);
    if v_ruins is not null then
      raise exception 'Talhões que não existem na Base de hoje: %', v_ruins;
    end if;
    -- Cada talhão vindo de shape precisa de um envio de ajuste desta fazenda já lido; a mensagem diz o que falta.
    for v_it in select e from jsonb_array_elements(coalesce(p_escopo->'incluir', '[]')) e where e->>'fonte' = 'shape' loop
      if nullif(v_it->>'envio_id', '') is null then
        raise exception 'Envie o shape de ajuste antes de gerar.';
      end if;
      select * into v_env from hub.drone_envios where id = (v_it->>'envio_id')::bigint;
      if v_env.id is null or v_env.cod_faz <> v_sol.cod_faz or v_env.tipo <> 'ajuste' then
        raise exception 'O shape de ajuste não é desta fazenda. Envie o shape da fazenda %.', v_sol.cod_faz;
      end if;
      if v_env.status in ('fila', 'processando') then
        raise exception 'O shape de ajuste ainda está sendo lido. Espere a leitura terminar.';
      end if;
      if v_env.status = 'erro' then
        if v_env.erro is null then
          raise exception 'O shape de ajuste deu erro. Envie outro.';
        end if;
        raise exception 'O shape de ajuste deu erro: %. Envie outro.', v_env.erro;
      end if;
    end loop;
  else
    select id into v_inf from hub.drone_infestacoes where solicitacao_id = v_sol.id order by id desc limit 1;
    if v_inf is null then
      raise exception 'Envie a infestação antes de gerar a Catação';
    end if;
  end if;

  insert into hub.drone_geracoes (solicitacao_id, infestacao_id, escopo, pedido_por)
  values (v_sol.id, v_inf, p_escopo, auth.uid()) returning id into v_id;
  update hub.drone_solicitacoes
     set status = 'em_elaboracao', iniciado_em = coalesce(iniciado_em, now()),
         responsavel_id = coalesce(responsavel_id, auth.uid())
   where id = v_sol.id;
  return v_id;
end $$;

create or replace function hub.drone_publicar_pedido(p_geracao_id bigint, p_motivo text)
returns void language plpgsql security definer set search_path = hub as $$
declare v_g hub.drone_geracoes; v_tipo text; v_cod int; v_tem_rev boolean;
begin
  if not hub.pode_editar('drone') then
    raise exception 'Sem permissão para publicar projetos de drone';
  end if;
  select * into v_g from hub.drone_geracoes where id = p_geracao_id for update;
  if v_g.id is null or v_g.status <> 'pronta' then
    raise exception 'A prévia % não está pronta para publicar', p_geracao_id;
  end if;
  select s.tipo, s.cod_faz into v_tipo, v_cod from hub.drone_solicitacoes s where s.id = v_g.solicitacao_id;
  if exists (select 1 from hub.drone_envios e
              where e.solicitacao_id = v_g.solicitacao_id and e.tipo = 'infestacao'
                and e.status in ('fila', 'processando') and e.enviado_em > now() - interval '2 hours') then
    raise exception 'Os arquivos de infestação ainda estão sendo lidos. Espere a leitura terminar.';
  end if;
  select exists (select 1 from hub.projetos p join hub.projeto_revisoes r on r.projeto_id = p.id
                  where p.modulo_id = 'drone' and p.tipo = 'individual' and p.cod_faz = v_cod
                    and r.documento = v_tipo) into v_tem_rev;
  if v_tipo = 'normal' and v_tem_rev and length(trim(coalesce(p_motivo, ''))) = 0 then
    raise exception 'Informe o motivo da nova revisão';
  end if;
  update hub.drone_geracoes
     set publicar_pedido_em = now(), publicar_motivo = nullif(trim(p_motivo), ''), publicar_por = auth.uid(),
         publicacao_erro = null, publicacao_iniciada_em = null
   where id = p_geracao_id;
end $$;

notify pgrst, 'reload schema';
commit;
