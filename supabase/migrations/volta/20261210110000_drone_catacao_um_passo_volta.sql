-- Desfaz 20261210110000_drone_catacao_um_passo.sql. Volte antes o app/ (o front passa p_gerar) e o agente
-- (chama drone_encadear_geracao); sem isso, o envio da infestação e a leitura deles quebram.
-- Corpos antigos: drone_pedir_geracao e drone_publicar_pedido de 20261008090000_drone_parte2.sql;
-- drone_registrar_envio (5 parâmetros) de 20261009090000_drone_melhorias.sql.
begin;

drop function if exists hub.drone_encadear_geracao(bigint);

create or replace function hub.drone_pedir_geracao(p_solicitacao_id bigint, p_escopo jsonb default null)
returns bigint language plpgsql security definer set search_path = hub as $$
declare v_sol hub.drone_solicitacoes; v_id bigint; v_inf bigint; v_ruins int[];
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
    if exists (select 1 from jsonb_array_elements(coalesce(p_escopo->'incluir', '[]')) e
                where e->>'fonte' = 'shape' and not exists (
                  select 1 from hub.drone_envios v where v.id = (e->>'envio_id')::bigint
                     and v.cod_faz = v_sol.cod_faz and v.tipo = 'ajuste' and v.status = 'ok')) then
      raise exception 'O shape de ajuste ainda não foi processado (ou é de outra fazenda)';
    end if;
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


drop function if exists hub.drone_registrar_envio(int, text, int, bigint, text[], boolean);

create function hub.drone_registrar_envio(p_cod_faz int, p_tipo text, p_classe_m int,
                                                     p_solicitacao_id bigint, p_arquivos text[])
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
  insert into hub.drone_envios (cod_faz, tipo, classe_m, solicitacao_id, arquivos, enviado_por)
  values (p_cod_faz, p_tipo, p_classe_m, p_solicitacao_id, p_arquivos, auth.uid())
  returning id into v_id;
  return v_id;
end $$;
revoke all on function hub.drone_registrar_envio(int, text, int, bigint, text[]) from public, anon;
grant execute on function hub.drone_registrar_envio(int, text, int, bigint, text[]) to authenticated, service_role;

alter table hub.drone_geracoes drop column if exists substitui_geracao_id;
alter table hub.drone_envios drop column if exists gerar_ao_terminar;

notify pgrst, 'reload schema';
commit;
