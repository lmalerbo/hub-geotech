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
  update hub.drone_geracoes g set status = 'descartada'
    from hub.drone_solicitacoes s
   where s.id = g.solicitacao_id and s.cod_faz = v_sol.cod_faz and s.tipo = v_sol.tipo
     and g.status in ('fila', 'pronta');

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

notify pgrst, 'reload schema';
commit;
