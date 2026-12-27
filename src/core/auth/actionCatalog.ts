// ════════════════════════════════════════════════════════════════════════════
//  CATÁLOGO DE AÇÕES — fonte da verdade do que cada módulo expõe pro sistema
//  de Perfis de Acesso.
//
//  Cada ação tem id (estável, usado em código) + label (mostrado no editor).
//  Mexer em label = só UX. Mexer em id = breaking change (precisa migrar
//  perfis existentes que referenciam o id antigo).
//
//  Este catálogo é gerado a partir da revisão manual do master (rascunho em
//  /permissoes-rascunho.html, exportada em 2026-05-25).
//
//  Self-service NÃO entra aqui. As ações automáticas pra qualquer pessoa
//  (sua escala, sua gorjeta, FAQ, fale com DP, reuniões agendadas) são
//  baseline universal, não passam pelo sistema de perfil.
// ════════════════════════════════════════════════════════════════════════════

export type CatalogoModulo = {
  id: string;                       // = ModuleId (mantemos string solta aqui pra
                                    //  acomodar módulos novos sem mexer em types/index)
  icon: string;
  label: string;
  desc: string;
  area: "operacao" | "appmise" | "time" | "gestao";
  acoes: CatalogoAcao[];
};

export type CatalogoAcao = {
  id: string;                       // estável, usado em PermissoesPerfil
  label: string;
  /**
   * Se true, marca a ação como "sensível" (LGPD / dados pessoais). UI do
   * editor exibe um 🔒 do lado. Útil pra alertar o master que essa ação
   * dá acesso a PII de cliente, dados de funcionário, financeiro, etc.
   */
  sensivel?: boolean;
};

// ─── CATÁLOGO ──────────────────────────────────────────────────────────────

export const CATALOGO: CatalogoModulo[] = [
  {
    id: "arquivos",
    icon: "folder-open",
    label: "Arquivos",
    desc: "Gestão documental sobre o Drive das empresas: mapa, envio com IA, monitor, padronização, auditoria e lixeira",
    area: "gestao",
    acoes: [
      { id: "ver",            label: "Ver e navegar os arquivos da empresa" },
      { id: "editar",         label: "Enviar arquivos e mandar pra lixeira" },
      { id: "configurar",     label: "Configurar: vínculos, padronização, permissões, auditoria", sensivel: true },
      { id: "receberAvisos",  label: "Receber avisos do monitor documental na Central de Avisos", sensivel: true },
    ],
  },
  {
    id: "reservas",
    icon: "calendar-check",
    label: "Reservas + CRM",
    desc: "Reservas do dia, CRM de clientes, salões/mesas, templates",
    area: "operacao",
    acoes: [
      { id: "verFuturas",     label: "Ver reservas (hoje em diante)" },
      { id: "verPassadas",    label: "Ver reservas passadas", sensivel: true },
      { id: "criar",          label: "Criar nova reserva" },
      { id: "editar",         label: "Editar reserva" },
      { id: "cancelar",       label: "Cancelar reserva" },
      { id: "chegou",         label: "Marcar 'chegou'" },
      { id: "whatsapp",       label: "Disparar WhatsApp de confirmação" },
      { id: "notaCliente",    label: "Adicionar nota ao cliente" },
      { id: "mesclar",        label: "Mesclar clientes duplicados" },
      { id: "verCRM",         label: "Ver tab Clientes (CRM completo)", sensivel: true },
      { id: "editarCliente",  label: "Editar dados cadastrais do cliente", sensivel: true },
      { id: "excluirCliente", label: "Excluir cliente", sensivel: true },
      { id: "configurar",     label: "Configurar salões / mesas / templates" },
    ],
  },
  {
    id: "redes",
    icon: "instagram",
    label: "Redes Sociais",
    desc: "Planejar, agendar e visualizar posts do Instagram",
    area: "operacao",
    acoes: [
      { id: "ver",        label: "Ver o planejador e o calendário" },
      { id: "criar",      label: "Criar e agendar posts" },
      { id: "editar",     label: "Editar posts" },
      { id: "excluir",    label: "Excluir posts" },
      { id: "publicar",   label: "Publicar na hora / aprovar publicação", sensivel: true },
    ],
  },
  {
    id: "horarios",
    icon: "store",
    label: "Horários",
    desc: "Horário regular semanal + exceções (feriados, datas especiais)",
    area: "operacao",
    acoes: [
      { id: "ver",                 label: "Ver horários" },
      { id: "editarRegular",       label: "Editar horário regular semanal" },
      { id: "gerenciarExcecoes",   label: "Adicionar/editar/remover exceções" },
      { id: "marcarSyncGoogle",    label: "Marcar sincronização com Google Business" },
      { id: "configurarUrlGoogle", label: "Configurar URL do Google Business (Geral)" },
    ],
  },
  {
    id: "sites",
    icon: "globe",
    label: "Sites",
    desc: "Site público do restaurante (história, cardápio, contato, tema)",
    area: "operacao",
    acoes: [
      { id: "ver",            label: "Ver configuração do site" },
      { id: "editarTextos",   label: "Editar textos (história, hero, etc)" },
      { id: "editarContato",  label: "Editar contato (endereço, telefone, redes)" },
      { id: "editarTema",     label: "Editar tema (cores, fontes, escalas)" },
      { id: "uploadCardapio", label: "Trocar PDF do cardápio (PT/EN)" },
      { id: "uploadAssets",   label: "Trocar logo / favicon / hero" },
      { id: "publicar",       label: "Publicar / despublicar site" },
    ],
  },
  {
    id: "cardapio",
    icon: "book-open",
    label: "Cardápio",
    desc: "Elaboração dos cardápios (comidas, bebidas, vinhos) — itens, preços, layout do PDF",
    area: "operacao",
    acoes: [
      { id: "ver",     label: "Ver cardápios" },
      { id: "editar",  label: "Editar cardápios (itens, preços, layout)" },
    ],
  },
  {
    id: "ocorrencias",
    icon: "triangle-alert",
    label: "Ocorrências",
    desc: "Registros de incidentes, problemas, ações corretivas",
    area: "operacao",
    acoes: [
      { id: "receberAvisos",   label: "Receber avisos deste módulo na Central de Avisos", sensivel: true },
      { id: "criar",       label: "Registrar ocorrência" },
      { id: "gerenciar",   label: "Gerenciar no Kanban (ver todas + mover)" },
      { id: "ver",         label: "Ver ocorrências" },
      { id: "editar",      label: "Editar / atualizar status" },
      { id: "estatistics", label: "Ver relatórios / estatísticas" },
    ],
  },
  {
    id: "rotinas",
    icon: "repeat",
    label: "Rotinas",
    desc: "Lembretes recorrentes de tarefas do sistema atribuídos a pessoas",
    area: "operacao",
    acoes: [
      { id: "gerenciar", label: "Criar / editar / atribuir rotinas" },
      { id: "ver",       label: "Ver todas as rotinas do restaurante" },
    ],
  },
  {
    id: "eventos",
    icon: "party-popper",
    label: "Eventos privados",
    desc: "Pedidos de evento na laje/espaço (em dev)",
    area: "operacao",
    acoes: [
      { id: "receberAvisos",   label: "Receber avisos deste módulo na Central de Avisos", sensivel: true },
      { id: "verLeads",   label: "Ver leads / pedidos pendentes" },
      { id: "editar",     label: "Editar pedido" },
      { id: "responder",  label: "Aprovar / rejeitar / responder" },
      { id: "configurar", label: "Configurar espaços, capacidades" },
    ],
  },

  // ─── AppMise (em dev) ────────────────────────────────────────────────────
  {
    id: "compras",
    icon: "shopping-cart",
    label: "Compras (AppMise)",
    desc: "Ciclo de abastecimento: contagens → pedidos → recebimento",
    area: "appmise",
    acoes: [
      { id: "receberAvisos",   label: "Receber avisos deste módulo na Central de Avisos", sensivel: true },
      { id: "verPedidos",         label: "Ver pedidos" },
      { id: "criarPedido",        label: "Criar pedido / aprovar sugestão" },
      { id: "enviarWhatsapp",     label: "Enviar pedido via WhatsApp" },
      { id: "receber",            label: "Receber pedido (conferência)" },
      { id: "configurarFornecs",  label: "Configurar fornecedores" },
      { id: "configurarProdutos", label: "Configurar produtos e categorias" },
    ],
  },
  {
    id: "contagens",
    icon: "boxes",
    label: "Contagens (AppMise)",
    desc: "Contagem de estoque por espaço (bar, estoque, câmara…)",
    area: "appmise",
    acoes: [
      { id: "ver",              label: "Ver contagens e painel" },
      { id: "lancar",           label: "Fazer a contagem (contar)" },
      { id: "conferir",         label: "Conferir contagem (painel ao vivo + editar)" },
      { id: "editarFinalizada", label: "Editar/corrigir contagem já finalizada" },
      { id: "cancelar",         label: "Encerrar/matar contagem em andamento", sensivel: true },
      { id: "configurar",       label: "Configurar produtos e espaços" },
    ],
  },
  {
    id: "abastecimento",
    icon: "boxes",
    label: "Abastecimento",
    desc: "Módulo unificado: Contar · Pedir · Cadastro (substitui Contagens + Compras)",
    area: "appmise",
    acoes: [
      { id: "receberAvisos",         label: "Receber avisos deste módulo na Central de Avisos", sensivel: true },
      { id: "contar",                label: "Contar (fazer a contagem)" },
      { id: "conferir",              label: "Acompanhar/conferir contagem ao vivo + editar" },
      { id: "cancelarContagem",      label: "Abortar contagem em andamento", sensivel: true },
      { id: "editarContagem",        label: "Editar/corrigir contagem finalizada" },
      { id: "verPedidos",            label: "Ver pedidos (acompanhar)" },
      { id: "pedir",                 label: "Criar / aprovar pedido" },
      { id: "enviarPedido",          label: "Enviar pedido (WhatsApp / e-mail / etc.)" },
      { id: "receber",               label: "Receber pedido (conferência)" },
      { id: "cadastrarProdutos",     label: "Cadastro: produtos, espaços, áreas, ferramentas" },
      { id: "cadastrarFornecedores", label: "Cadastro: fornecedores e grupos" },
    ],
  },
  {
    id: "checklists",
    icon: "list-checks",
    label: "Checklists operacionais",
    desc: "Templates de checklist e execuções",
    area: "appmise",
    acoes: [
      { id: "receberAvisos", label: "Receber avisos deste módulo na Central de Avisos", sensivel: true },
      { id: "executar",   label: "Executar checklist do dia" },
      { id: "verTime",    label: "Ver execuções de todos" },
      { id: "configurar", label: "Criar/editar templates" },
    ],
  },
  {
    id: "seguranca",
    icon: "shield-check",
    label: "Segurança Sanitária",
    desc: "Avaliação de boas práticas (nutricionista) → plano de ação",
    area: "operacao",
    acoes: [
      { id: "preencher",  label: "Preencher avaliação (nutricionista)" },
      { id: "ver",        label: "Ver avaliações e histórico" },
      { id: "configurar", label: "Editar o checklist-modelo" },
      { id: "resolverAcoes", label: "Resolver ações do plano (operação)" },
      { id: "transferirResponsavel", label: "Transferir responsável de uma ação" },
      { id: "receberAvisos", label: "Receber avisos deste módulo na Central de Avisos", sensivel: true },
    ],
  },
  {
    id: "recebimento",
    icon: "package-check",
    label: "Recebimento de produtos",
    desc: "Conferência e recebimento de notas fiscais (OCR), arquivamento no Drive",
    area: "appmise",
    acoes: [
      { id: "receberAvisos",   label: "Receber avisos deste módulo na Central de Avisos", sensivel: true },
      { id: "receber",    label: "Receber (dar entrada na nota)" },
      { id: "ver",        label: "Ver recebimentos (lista completa)" },
      { id: "editar",     label: "Editar recebimentos" },
      { id: "configurar", label: "Configurações (pasta do Drive)" },
    ],
  },
  {
    id: "estoqueValidade",
    icon: "calendar-clock",
    label: "Estoques e Validades",
    desc: "Etiquetas de validade e gestão de estoque por lote (entrada por NF, baixa por QR, giro PVPS/PEPS)",
    area: "appmise",
    acoes: [
      { id: "receberAvisos", label: "Receber avisos deste módulo na Central de Avisos", sensivel: true },
      { id: "ver",        label: "Ver estoque, validades e locais" },
      { id: "operar",     label: "Dar entrada e baixa (operação diária)" },
      { id: "editar",     label: "Cadastrar produtos e locais de estoque" },
      { id: "configurar", label: "Configurações (layout da etiqueta, regras de giro)" },
    ],
  },
  {
    id: "fechamentoCaixa",
    icon: "wallet",
    label: "Fechamento de Caixa",
    desc: "Fechamento de caixa por turno: anexos (comprovante, filipetas, comandas), valores e email aos sócios",
    area: "appmise",
    acoes: [
      { id: "receberAvisos",   label: "Receber avisos deste módulo na Central de Avisos", sensivel: true },
      { id: "fechar",     label: "Fazer fechamento (dar entrada)" },
      { id: "ver",        label: "Ver fechamentos enviados (lista completa)", sensivel: true },
      { id: "painel",     label: "Ver Painel de faturamento (dashboard)", sensivel: true },
      { id: "editar",     label: "Editar fechamentos" },
      { id: "configurar", label: "Configurações (pasta do Drive, sócios)" },
    ],
  },
  {
    id: "fichas",
    icon: "clipboard-list",
    label: "Fichas técnicas",
    desc: "Custo de pratos, ingredientes, equipamentos",
    area: "appmise",
    acoes: [
      { id: "ver",            label: "Ver fichas técnicas" },
      { id: "editar",         label: "Editar fichas" },
      { id: "configInsumos",  label: "Configurar insumos (preços, unidades)" },
      { id: "configEquips",   label: "Configurar equipamentos" },
    ],
  },

  // ─── TIME ─────────────────────────────────────────────────────────────────
  {
    id: "escala",
    icon: "calendar-range",
    label: "Previsão de Escala",
    desc: "Escala prevista do time (planejamento) — base do VT/benefícios e do que o empregado vê",
    area: "time",
    acoes: [
      { id: "verPropria",      label: "Ver sua escala (já no self-service)" },
      { id: "verTime",         label: "Ver escala de todos do time", sensivel: true },
      { id: "editar",          label: "Editar escala (mudar turnos)" },
      { id: "aprovarTrocas",   label: "Aprovar pedidos de troca" },
      { id: "aprovarSolicitacoes", label: "Aprovar ajustes de escala solicitados pelo empregado" },
      { id: "receberAvisos",   label: "Receber avisos de escala na Central de Avisos (solicitações de ajuste)" },
      { id: "publicar",        label: "Publicar mês pra time ver" },
      { id: "exportar",        label: "Exportar/imprimir escala" },
      { id: "planejarPrevista",label: "Planejar escala prevista" },
      { id: "configurarEscalas",label: "Cadastrar escalas nomeadas (catálogo)", sensivel: true },
    ],
  },
  {
    id: "escalaPraticada",
    icon: "calendar-check",
    label: "Escala Praticada",
    desc: "Como o mês foi de fato (só leitura) — abastecida pelo ponto/PTRP e freelas",
    area: "time",
    // Sem permissão própria: a visibilidade segue a da Previsão de Escala
    // (quem vê a escala do time vê a praticada). Ação só pra o catálogo não vazio.
    acoes: [
      { id: "ver", label: "Ver a escala praticada do time (só leitura)" },
    ],
  },
  {
    id: "fechamentoEscala",
    icon: "lock",
    label: "Fechamento de escala",
    desc: "Fechar mês de escala (passa a contar pra gorjeta)",
    area: "time",
    acoes: [
      { id: "ver",     label: "Ver fechamentos passados" },
      { id: "fechar",  label: "Fechar mês" },
      { id: "reabrir", label: "Reabrir mês fechado", sensivel: true },
    ],
  },
  {
    id: "gorjetas",
    icon: "coins",
    label: "Gorjetas",
    desc: "Cálculo e distribuição de gorjeta",
    area: "time",
    acoes: [
      { id: "receberAvisos",   label: "Receber avisos deste módulo na Central de Avisos", sensivel: true },
      { id: "verExtratoProprio", label: "Ver seu extrato (já no self-service)" },
      { id: "verTime",           label: "Ver gorjetas de todos do time", sensivel: true },
      { id: "lancar",            label: "Lançar valor recebido no dia" },
      { id: "configurarRegra",   label: "Editar regra de divisão (assembleia)", sensivel: true },
      { id: "exportar",          label: "Exportar/imprimir relatório", sensivel: true },
    ],
  },
  {
    id: "beneficios2",
    icon: "gift",
    label: "Benefícios",
    desc: "Pagamento e ajuste de VT/VR + auxílios por valor diário (novo módulo, substitui VT/VR/Benefícios)",
    area: "time",
    acoes: [
      { id: "receberAvisos", label: "Receber avisos deste módulo na Central de Avisos", sensivel: true },
      { id: "ver",           label: "Ver pagamentos e ajustes de todos", sensivel: true },
      { id: "configurar",    label: "Confirmar pagamento, fechar ajuste, exportar (Caju/Pix/PDF)", sensivel: true },
    ],
  },
  {
    id: "freelas",
    icon: "user-plus",
    label: "Freelas",
    desc: "Vagas pontuais (cobrir um turno, etc) + ciclo de pagamento",
    area: "time",
    acoes: [
      { id: "verVagas",          label: "Ver vagas disponíveis" },
      { id: "candidatar",        label: "Candidatar-se" },
      { id: "criarVaga",         label: "Criar / publicar vaga" },
      { id: "atribuir",          label: "Atribuir vaga a alguém" },
      { id: "avaliar",           label: "Avaliar performance do freela" },
      { id: "lancarTurnos",      label: "Lançar turnos do freela" },
      { id: "lancarRetroativo",  label: "Lançar turno em data passada (retroativo)", sensivel: true },
      { id: "atribuirValor",     label: "Atribuir valor de hora/diária do freela", sensivel: true },
      { id: "fecharLote",        label: "Fechar lote de freelas da semana", sensivel: true },
      { id: "acessarDados",      label: "Acessar dados do freela (CPF, contato)", sensivel: true },
      { id: "verRelatoriosLote", label: "Acessar relatórios de lotes passados", sensivel: true },
    ],
  },
  {
    id: "reunioes",
    icon: "presentation",
    label: "Reuniões",
    desc: "Agenda de reuniões, pautas, atas",
    area: "time",
    acoes: [
      { id: "verPropria",  label: "Ver reuniões suas (já no self-service)" },
      { id: "verTodas",    label: "Ver agenda completa do restaurante" },
      { id: "criar",       label: "Agendar reunião" },
      { id: "editar",      label: "Editar (mudar data, participantes)" },
      { id: "pauta",       label: "Adicionar pauta / ações / decisões" },
      { id: "verPassadas", label: "Ver reuniões passadas" },
    ],
  },
  {
    id: "trilha",
    icon: "route",
    label: "Trilha do empregado",
    desc: "Histórico cronológico completo do empregado — dados ultra sensíveis (LGPD + trabalhista). Só perfis autorizados.",
    area: "time",
    acoes: [
      { id: "ver",        label: "Ver trilha de qualquer pessoa", sensivel: true },
      { id: "lancar",     label: "Lançar evento manual (advertência, treinamento, etc)", sensivel: true },
      { id: "editar",     label: "Editar evento", sensivel: true },
      { id: "anular",     label: "Anular evento (não apaga)", sensivel: true },
      { id: "verAuditoria", label: "Ver log de quem viu a trilha", sensivel: true },
      { id: "configurar", label: "Configurar tipos de evento" },
      // legado
      { id: "verTime",    label: "(legado) Ver trilha — use 'ver'", sensivel: true },
    ],
  },
  {
    id: "ideias",
    icon: "lightbulb",
    label: "Banco de ideias",
    desc: "Sugestões do time pra melhorar a casa",
    area: "time",
    acoes: [
      { id: "receberAvisos",   label: "Receber avisos deste módulo na Central de Avisos", sensivel: true },
      { id: "submeter", label: "Submeter ideia" },
      { id: "privadas", label: "Pode criar ideias privadas (só dele; o master vê todas)", sensivel: true },
      { id: "gerenciar", label: "Gerenciar no Kanban (ver todas + mover)" },
      { id: "ver",      label: "Ver ideias submetidas" },
      { id: "moderar",  label: "Aprovar / rejeitar / classificar" },
      { id: "executar", label: "Marcar como implementada" },
    ],
  },

  {
    id: "planoDeAcao",
    icon: "list-todo",
    label: "Tarefas — modo simplificado (operação)",
    desc: "Perfil da operação: abre o item 'Tarefas' na LISTA ENXUTA mobile (concluir com um toque). Quem tem só permissões aqui (e nenhuma em 'Tarefas — modo avançado') abre o item 'Tarefas' no modo SIMPLIFICADO.",
    area: "time",
    acoes: [
      { id: "receberAvisos", label: "Receber avisos deste módulo na Central de Avisos", sensivel: true },
      { id: "criar",     label: "Criar ação (avulsa)" },
      { id: "verMinhas", label: "Ver as minhas ações (onde sou responsável)" },
      { id: "verTodas",  label: "Ver as ações de todo mundo" },
      { id: "kanban",    label: "Acessar o quadro Kanban (mostra só o que você pode ver)" },
      { id: "editar",    label: "Editar / mover / mudar status / responsável" },
    ],
  },

  {
    id: "whatsapp",
    icon: "messages-square",
    label: "WhatsApp (atendimento)",
    desc: "Atendimento pelos números conectados (device-link). Quem usa cada número se define por número; aqui é o que pode FAZER.",
    area: "gestao",
    acoes: [
      { id: "ver",           label: "Ver as conversas recebidas" },
      { id: "responder",     label: "Responder mensagens" },
      { id: "vincular",      label: "Vincular conversa a pessoa/restaurante e aplicar tags" },
      { id: "gerenciarTags", label: "Criar/editar as tags de conversa", sensivel: true },
      { id: "configurar",    label: "Configurar números (criar, conectar, atribuir usuários)", sensivel: true },
    ],
  },

  // ─── GESTÃO ──────────────────────────────────────────────────────────────
  {
    id: "comunicados",
    icon: "send",
    label: "Comunicados",
    desc: "Anúncios da gestão pro time",
    area: "gestao",
    acoes: [
      { id: "ler",         label: "Ler comunicados (todos vêem por padrão)" },
      { id: "criar",       label: "Criar comunicado" },
      { id: "editar",      label: "Editar comunicado" },
      { id: "deletar",     label: "Apagar comunicado" },
      { id: "verLeituras", label: "Ver quem leu (acks)" },
    ],
  },
  {
    id: "processoSeletivo",
    icon: "user-search",
    label: "Processo Seletivo",
    desc: "Vagas + candidaturas (kanban) até aprovar/rejeitar",
    area: "gestao",
    acoes: [
      { id: "ver",              label: "Ver processo seletivo (vagas e candidaturas)" },
      { id: "receberCandidaturas", label: "Receber avisos de novas candidaturas na Central de Avisos", sensivel: true },
      { id: "gerenciarVagas",   label: "Criar/editar vagas", sensivel: true },
      { id: "triar",            label: "Mover candidato no kanban / triar" },
      { id: "transferir",       label: "Transferir candidatura para outra pessoa", sensivel: true },
      { id: "aprovar",          label: "Aprovar/rejeitar e enviar pra Admissão", sensivel: true },
    ],
  },
  {
    id: "admissao",
    icon: "user-round-plus",
    label: "Admissão",
    desc: "Triagem de candidatos + processo de admissão",
    area: "gestao",
    acoes: [
      { id: "receberAvisos",   label: "Receber avisos deste módulo na Central de Avisos", sensivel: true },
      { id: "verCandidaturas",  label: "Ver candidaturas (trabalhe-conosco)", sensivel: true },
      { id: "triar",            label: "Triar / classificar candidato" },
      { id: "iniciarAdmissao",  label: "Iniciar processo de admissão", sensivel: true },
      { id: "concluirAdmissao", label: "Concluir (vira pessoa do time)", sensivel: true },
      { id: "configurar",       label: "Configurar etapas do processo" },
    ],
  },
  {
    id: "recursos",
    icon: "book-open",
    label: "Recursos",
    desc: "Catálogo de itens emprestáveis (uniforme, ferramenta, etc)",
    area: "gestao",
    acoes: [
      { id: "verCatalogo", label: "Ver catálogo" },
      { id: "aprovar",     label: "Aprovar / negar solicitação" },
      { id: "configurar",  label: "Adicionar / editar itens do catálogo" },
    ],
  },
  {
    id: "excecoes",
    icon: "clock",
    label: "Exceções (Sólides)",
    desc: "Inconformidades, ajustes de ponto, compatibilidade com Sólides",
    area: "gestao",
    acoes: [
      { id: "verInconformidades", label: "Ver inconformidades", sensivel: true },
      { id: "ajustes",            label: "Aprovar / rejeitar ajustes de ponto", sensivel: true },
      { id: "compatibilidade",    label: "Ver tab Compatibilidade Sólides" },
      { id: "configurar",         label: "Configurar regras de exceção" },
    ],
  },
  {
    id: "analise-ponto",
    icon: "chart-column",
    label: "Análise de Ponto (Sólides)",
    desc: "Relatório de inconsistências de ponto (A Corrigir × A Avaliar) e correções",
    area: "gestao",
    acoes: [
      { id: "ver",       label: "Ver análise de ponto (relatórios)", sensivel: true },
      { id: "solicitar", label: "Enviar apontamentos pro empregado + marcar 'ciente'", sensivel: true },
      { id: "aprovar",   label: "Aprovar / reprovar ajustes de ponto do empregado", sensivel: true },
      { id: "corrigir",  label: "Corrigir manualmente (editar/excluir batida, lançar ajuste)", sensivel: true },
      { id: "afastamentos", label: "Lançar afastamentos / férias", sensivel: true },
      { id: "fecharFolha", label: "Fechar folha do empregado (gerar praticada do ponto)", sensivel: true },
    ],
  },
  {
    id: "ponto",
    icon: "fingerprint",
    label: "Ponto (PTRP)",
    desc: "Tratamento de ponto (Portaria 671): conferência/apuração, sincronização das batidas e regras (CCT)",
    area: "gestao",
    acoes: [
      { id: "conferir",    label: "Conferência / apuração + tratar exceções", sensivel: true },
      { id: "validar",     label: "Validar exceções da minha área (líder) — atrasos", sensivel: true },
      { id: "banco",       label: "Banco de horas / compensação", sensivel: true },
      { id: "sincronizar", label: "Sincronização das batidas (Sólides → app)", sensivel: true },
      { id: "regras",      label: "Regras / convenções (CCT) por empresa", sensivel: true },
    ],
  },
  {
    id: "prazos",
    icon: "alarm-clock",
    label: "Prazos",
    desc: "Agenda única de vencimentos: contas, técnicos, trabalhistas e avulsos, com laudo e agendamento. Acesso granular por categoria.",
    area: "gestao",
    acoes: [
      { id: "verConta",         label: "Ver prazos de Financeiro", sensivel: true },
      { id: "gerirConta",       label: "Gerir Financeiro (criar/editar/agendar/resolver)", sensivel: true },
      { id: "verTecnico",       label: "Ver prazos de Operação" },
      { id: "gerirTecnico",     label: "Gerir Operação (criar/editar/agendar/resolver/laudo)" },
      { id: "verTrabalhista",   label: "Ver prazos de Pessoas", sensivel: true },
      { id: "gerirTrabalhista", label: "Gerir Pessoas (criar/editar/agendar/resolver)", sensivel: true },
      { id: "verAvulso",        label: "Ver prazos de Diretoria" },
      { id: "gerirAvulso",      label: "Gerir Diretoria (criar/editar/agendar/resolver)" },
      { id: "configurar",       label: "Gerenciar imóveis, pasta do Drive e puxar existentes" },
      { id: "receberAvisos",    label: "Receber avisos de vencimento na Central (só das categorias que vê)" },
      { id: "verTodasEmpresas", label: "Ver todas as empresas de uma vez (só as que a pessoa tem acesso)", sensivel: true },
    ],
  },
  {
    id: "folhas",
    icon: "receipt-text",
    label: "Conferência de Folhas",
    desc: "Auditoria das folhas de pagamento (espelhos do Senador) contra gorjeta, adiantamento e mês anterior",
    area: "gestao",
    acoes: [
      { id: "ver",        label: "Ver conferências e findings", sensivel: true },
      { id: "conferir",   label: "Subir espelhos e rodar a conferência", sensivel: true },
      { id: "whitelist",  label: "Editar exceções (whitelist)", sensivel: true },
      { id: "fechar",     label: "Fechar competência (vira baseline)", sensivel: true },
    ],
  },
  {
    id: "pessoas",
    icon: "users",
    label: "Pessoas",
    desc: "Cadastro do time, cargos, restaurantes vinculados",
    area: "gestao",
    acoes: [
      { id: "verLista",       label: "Ver lista de pessoas" },
      { id: "verDetalhes",    label: "Ver detalhes (CPF, endereço, contato)", sensivel: true },
      { id: "criar",          label: "Criar nova pessoa", sensivel: true },
      { id: "editarDados",    label: "Editar dados básicos (nome, contato)", sensivel: true },
      { id: "atribuirCargo",  label: "Atribuir / mudar cargo" },
      { id: "atribuirRest",   label: "Atribuir / remover restaurantes" },
      { id: "atribuirPerfil", label: "Atribuir perfil de acesso", sensivel: true },
      { id: "demitir",        label: "Demitir / desativar", sensivel: true },
      { id: "excluir",        label: "Excluir definitivamente", sensivel: true },
    ],
  },
  {
    id: "uniformes",
    icon: "shirt",
    label: "Uniformes & EPIs",
    desc: "Catálogo, estoque, entregas e termos de uniformes e EPIs",
    area: "gestao",
    acoes: [
      { id: "receberAvisos",   label: "Receber avisos deste módulo na Central de Avisos", sensivel: true },
      { id: "ver",              label: "Ver uniformes/EPIs (catálogo, estoque, entregas)" },
      { id: "gerenciarCatalogo", label: "Gerenciar catálogo (itens e kits por área)" },
      { id: "ajustarEstoque",   label: "Ajustar estoque (entradas/saídas)" },
      { id: "registrarEntrega", label: "Registrar entrega de uniforme/EPI" },
      { id: "cancelarEntrega",  label: "Cancelar / devolver entrega" },
      { id: "configurar",       label: "Configurar (template do termo, fornecedores)" },
    ],
  },
  {
    id: "ativos",
    icon: "credit-card",
    label: "Ativos por Empregado",
    desc: "Controle de itens únicos sob responsabilidade (cartão, celular, veículo, etc.): entrega, status e devolução",
    area: "gestao",
    acoes: [
      { id: "receberAvisos", label: "Receber avisos deste módulo na Central de Avisos", sensivel: true },
      { id: "ver",        label: "Ver ativos e entregas" },
      { id: "registrar",  label: "Registrar entrega, devolução e status" },
      { id: "configurar", label: "Excluir registros / configurações" },
    ],
  },
  {
    id: "configuracoes",
    icon: "settings",
    label: "Configurações gerais",
    desc: "Dados do restaurante, cargos, segurança",
    area: "gestao",
    acoes: [
      { id: "ver",             label: "Ver configurações" },
      { id: "editarRest",      label: "Editar dados do restaurante" },
      { id: "configCargos",    label: "Criar/editar cargos" },
      { id: "configSeguranca", label: "Configurar segurança (2FA, sessão)", sensivel: true },
    ],
  },
  {
    id: "fechamentoFin",
    icon: "calculator",
    label: "Fechamento Financeiro",
    desc: "Fechamento financeiro mensal — matriz item × empresa (tarefa, prazo, responsável e check por empresa)",
    area: "gestao",
    acoes: [
      { id: "ver",        label: "Ver o fechamento do mês (matriz e progresso)" },
      { id: "operar",     label: "Marcar/desmarcar checks e observações" },
      { id: "configurar", label: "Configurar itens, seções e empresas do fechamento", sensivel: true },
    ],
  },
  // ─── GESTOR DE TAREFAS + CADASTROS MESTRES ───────────────────────────────
  {
    id: "tarefas",
    icon: "list-todo",
    label: "Tarefas — modo avançado (Gestor completo)",
    desc: "Perfil de escritório: abre o Gestor de Tarefas completo (Área > Projeto > Tarefa). Quem tem QUALQUER permissão aqui abre o item 'Tarefas' no modo AVANÇADO. Pra dar o modo simplificado (lista da operação), use o módulo 'Tarefas (simplificado)' em vez deste.",
    area: "gestao",
    acoes: [
      { id: "verProprias",       label: "Ver suas tarefas (Minhas Tarefas)" },
      { id: "criar",             label: "Criar tarefa avulsa" },
      { id: "editarProprias",    label: "Editar suas tarefas (responsável/co-resp)" },
      { id: "editarTodas",       label: "Editar qualquer tarefa visível" },
      { id: "deletar",           label: "Excluir tarefa (vai pra lixeira)" },
      { id: "adminProjetos",     label: "Gerenciar áreas e projetos" },
      { id: "verLixeira",        label: "Acessar lixeira e restaurar tarefas", sensivel: true },
      { id: "gerarRecorrencias", label: "Disparar geração manual de tarefas-lembrete" },
    ],
  },
  {
    id: "investimentos",
    icon: "trending-up",
    label: "Novos Investimentos",
    desc: "Planilha de investimentos por projeto (por restaurante): lançamentos, comprovantes no Drive e extração por IA.",
    area: "gestao",
    acoes: [
      { id: "ver",          label: "Abrir e ver os investimentos/projetos" },
      { id: "lancar",       label: "Lançar, editar e subir comprovantes", sensivel: true },
      { id: "gerirProjetos", label: "Criar e editar projetos (e pasta do Drive)", sensivel: true },
      { id: "gerirCategorias", label: "Gerenciar categorias" },
    ],
  },
  {
    id: "mapaProjetos",
    icon: "git-fork",
    label: "Mapa de Projetos",
    desc: "Mapa mental das frentes de trabalho, compondo áreas/sub-áreas/tarefas do Gestor. Por enquanto pessoal (cada um vê os seus).",
    area: "gestao",
    acoes: [
      { id: "ver",       label: "Abrir o Mapa de Projetos e navegar" },
      { id: "gerenciar", label: "Criar/editar projetos e marcos; criar tarefas no Gestor", sensivel: true },
    ],
  },
  {
    id: "wikiProcessos",
    icon: "book-marked",
    label: "Wiki de Processos",
    desc: "Guias de funcionamento por área + assistente de IA que responde as dúvidas da equipe",
    area: "gestao",
    acoes: [
      { id: "abrir_pessoas",     label: "Pessoas — abrir guia e perguntar à IA" },
      { id: "editar_pessoas",    label: "Pessoas — publicar guia e gerir acervo", sensivel: true },
      { id: "abrir_financeiro",  label: "Financeiro — abrir guia e perguntar à IA" },
      { id: "editar_financeiro", label: "Financeiro — publicar guia e gerir acervo", sensivel: true },
      { id: "abrir_compras",     label: "Compras — abrir guia e perguntar à IA" },
      { id: "editar_compras",    label: "Compras — publicar guia e gerir acervo", sensivel: true },
      { id: "abrir_eventos",     label: "Eventos — abrir guia e perguntar à IA" },
      { id: "editar_eventos",    label: "Eventos — publicar guia e gerir acervo", sensivel: true },
    ],
  },
  {
    id: "documentos",
    icon: "file-text",
    label: "Documentos",
    desc: "Fábrica de documentos trabalhistas (advertência, contratos, desligamento, termos…) — gera o DOCX preenchido do escritório",
    area: "time",
    acoes: [
      { id: "gerar",          label: "Gerar documentos preenchidos", sensivel: true },
      { id: "configEmpresas", label: "Editar os dados trabalhistas das empresas", sensivel: true },
    ],
  },
  {
    id: "iaGovernanca",
    icon: "shield-alert",
    label: "Governança de IA",
    desc: "O módulo é só do master. Aqui você concede APENAS quem recebe os alertas de uso fora do escopo (LGPD) na Central de Avisos.",
    area: "gestao",
    acoes: [
      { id: "receberAlertas", label: "Receber alertas de perguntas fora do escopo (na Central de Avisos)", sensivel: true },
    ],
  },
  {
    id: "fichas",
    icon: "clipboard-list",
    label: "Fichas Técnicas",
    desc: "Produção (sem custo), custos/CMV, cadastro e planejamento",
    area: "operacao",
    acoes: [
      { id: "ver",         label: "Ver produção (fichas escaladas, sem custo)" },
      { id: "editarFicha", label: "Cadastrar fichas e bases" },
      { id: "insumos",     label: "Cadastrar insumos e custos", sensivel: true },
      { id: "cardapio",    label: "Ver custos e CMV (financeiro)", sensivel: true },
      { id: "producao",    label: "Planejar produção (lote / calendário)" },
    ],
  },
  {
    id: "vendas",
    icon: "receipt",
    label: "Vendas",
    desc: "Registro de vendas fora do sistema fiscal (entre empresas, permutas)",
    area: "gestao",
    acoes: [
      { id: "ver",       label: "Ver vendas e cobranças", sensivel: true },
      { id: "lancar",    label: "Lançar nova venda", sensivel: true },
      { id: "quitar",    label: "Registrar pagamento / quitar venda (inclui permuta)", sensivel: true },
      { id: "cobrar",    label: "Gerar cobrança (WhatsApp)", sensivel: true },
      { id: "config",    label: "Cadastrar produtos, clientes e formas de pagamento" },
    ],
  },
  {
    id: "comandas",
    icon: "receipt",
    label: "Comandas",
    desc: "Comanda eletrônica de balcão (abre comanda, lança produtos, imprime produção e fecha)",
    area: "operacao",
    acoes: [
      { id: "ver",        label: "Acessar o módulo (ver comandas abertas)" },
      { id: "operar",     label: "Vender: abrir comanda, lançar produtos e fechar" },
      { id: "produtos",   label: "Cadastrar e editar produtos e categorias" },
      { id: "fechadas",   label: "Ver contas fechadas (histórico)", sensivel: true },
      { id: "relatorios", label: "Ver dashboard e relatórios de vendas", sensivel: true },
      { id: "estacoes",   label: "Configurar estações de impressão / impressoras" },
    ],
  },
  {
    id: "encomendas",
    icon: "package",
    label: "Encomendas",
    desc: "Lançamento de encomendas em etapas (PDV): cliente, produtos, retirada/entrega com frete, dashboard, produção e exportação",
    area: "operacao",
    acoes: [
      { id: "ver",        label: "Acessar o módulo (ver pedidos e dashboard)" },
      { id: "lancar",     label: "Lançar novo pedido" },
      { id: "editar",     label: "Editar pedido já lançado + marcar pago/status" },
      { id: "cancelar",   label: "Cancelar pedido" },
      { id: "excluir",    label: "Excluir pedido de vez (prefira cancelar)", sensivel: true },
      { id: "produtos",   label: "Config: eventos, produtos e preços (catálogo)" },
      { id: "frete",      label: "Config: parâmetros de frete" },
      { id: "faturamento", label: "Ver o faturamento total (R$) na lista de pedidos", sensivel: true },
      { id: "relatorios", label: "Ver produção e exportar (PDF/XLSX)", sensivel: true },
    ],
  },
  {
    id: "producaoSisp",
    icon: "fish",
    label: "Produção SISP",
    desc: "Fábrica de pescado sob inspeção (peixaria): recebimento, plano de produção, rendimento, estoque por lote e expedição/romaneio",
    area: "operacao",
    acoes: [
      { id: "ver",        label: "Acessar o módulo (esteira de produção)" },
      { id: "receber",    label: "Dar entrada de recebimento (matéria-prima)" },
      { id: "planejar",   label: "Gerar plano de produção" },
      { id: "produzir",   label: "Lançar produção e rendimento" },
      { id: "expedir",    label: "Expedir / romaneio (loja, restaurante, atacado)" },
      { id: "catalogo",   label: "Cadastrar espécies, cortes e fornecedores" },
      { id: "relatorios", label: "Ver rendimento, produto parado e margem", sensivel: true },
      { id: "config",     label: "Configurar registro SISP" },
    ],
  },
  {
    id: "musicaAmbiente",
    icon: "music",
    label: "Música Ambiente",
    desc: "Controla o som do restaurante pelo Spotify (AudioCast M5): conectar conta, escolher dispositivo, tocar playlists e músicas",
    area: "operacao",
    acoes: [
      { id: "ver",           label: "Abrir o módulo e controlar a música (dispositivo, play/pause/volume, playlists, busca)" },
      { id: "conectarConta", label: "Conectar / desconectar a conta Spotify", sensivel: true },
    ],
  },
  {
    id: "faturas",
    icon: "credit-card",
    label: "Faturas de Cartão",
    desc: "Subir faturas de cartão, classificar gastos e reembolsos entre empresas",
    area: "gestao",
    acoes: [
      { id: "ver",         label: "Ver faturas e lançamentos", sensivel: true },
      { id: "classificar", label: "Subir fatura e classificar lançamentos", sensivel: true },
      { id: "categorias",  label: "Gerenciar categorias" },
    ],
  },
  {
    id: "exames",
    icon: "stethoscope",
    label: "Exames Médicos",
    desc: "Gestão de exames periódicos dos empregados",
    area: "gestao",
    acoes: [
      { id: "receberAvisos",   label: "Receber avisos deste módulo na Central de Avisos", sensivel: true },
      { id: "ver",          label: "Ver exames dos empregados", sensivel: true },
      { id: "lancar",       label: "Lançar exame realizado / dar baixa", sensivel: true },
      { id: "anexarResult", label: "Anexar resultado (PDF da clínica)", sensivel: true },
      { id: "desativar",    label: "Desativar exame", sensivel: true },
      { id: "configurar",   label: "Configurar tipos de exame (master)" },
    ],
  },
  {
    id: "demissao",
    icon: "user-round-minus",
    label: "Demissão",
    desc: "Processo de demissão com kanban + cascata de inativação",
    area: "gestao",
    acoes: [
      { id: "receberAvisos",   label: "Receber avisos deste módulo na Central de Avisos", sensivel: true },
      { id: "ver",       label: "Ver processos de demissão", sensivel: true },
      { id: "iniciar",   label: "Iniciar processo de demissão", sensivel: true },
      { id: "processar", label: "Processar subtarefas + anexar docs", sensivel: true },
      { id: "bloquear",  label: "Bloquear acesso do empregado manualmente", sensivel: true },
      { id: "cancelar",  label: "Cancelar processo (reverte tudo)", sensivel: true },
      { id: "concluir",  label: "Finalizar demissão (inativa empregado)", sensivel: true },
      { id: "demitirSolides", label: "Demitir também na Sólides (integração)", sensivel: true },
    ],
  },
  {
    id: "perfisAcesso",
    icon: "user-round-cog",
    label: "Perfis de Acesso",
    desc: "Quem mexe nos perfis de acesso em si. Normalmente só master.",
    area: "gestao",
    acoes: [
      { id: "ver",      label: "Ver perfis existentes" },
      { id: "criar",    label: "Criar novo perfil", sensivel: true },
      { id: "editar",   label: "Editar perfil existente", sensivel: true },
      { id: "excluir",  label: "Excluir perfil", sensivel: true },
      { id: "atribuir", label: "Atribuir perfil a pessoas", sensivel: true },
    ],
  },
  {
    id: "portalEmpregado",
    icon: "house",
    label: "Portal do Empregado",
    desc: "Área pessoal do empregado (acessível em /portal/:rid). Cada ação habilita uma seção. Empregado nasce sem nenhuma — o perfil 'Portal do Empregado' libera o básico (escala, horários, gorjeta).",
    area: "time",
    acoes: [
      // ── Ativas ──
      { id: "acessar",         label: "Acessar o Portal do Empregado (entrar na tela)" },
      { id: "verMinhaEscala",  label: "Ver Minha Escala (turnos do mês) — inclui solicitar ajuste de dia" },
      { id: "verMeusHorarios", label: "Ver Meus Horários (jornada cadastrada) — inclui solicitar ajuste de horário" },
      { id: "verMinhaGorjeta", label: "Ver Minha Gorjeta (extrato mensal)" },
      { id: "verComunicados",  label: "Ver Comunicados (avisos da gestão)" },
      { id: "acessarFaleComDP",   label: "Enviar Fale com DP (empregado abre o canal pra falar com a gestão)" },
      { id: "receberFaleDp",      label: "Receber mensagens do Fale com DP na Central de Avisos", sensivel: true },
      // ── Reservadas pro futuro (sem UI ainda, mas já no catálogo pra o
      //    master poder decidir desde já em perfis customizados) ──
      { id: "verMinhaFolhaPonto", label: "Ver Minha Folha de Ponto (em breve)" },
      { id: "verMeusUniformes",   label: "Ver Meus Uniformes & EPIs (em breve)" },
      { id: "verMeusExames",      label: "Ver Meus Exames Médicos (em breve)", sensivel: true },
      { id: "verMeuVT",           label: "Ver Meu Vale Transporte (em breve)" },
    ],
  },
  {
    id: "chat",
    icon: "layout-dashboard",
    label: "Chat",
    desc: "Comunicação unificada — chat interno e WhatsApp externo. Linhas separadas (DP, FIN, Compras, restaurantes). Operadores respondem o que cabe na linha; master vê tudo.",
    area: "gestao",
    acoes: [
      { id: "acessar",            label: "Acessar o Chat (ver suas conversas)" },
      { id: "iniciar",            label: "Iniciar nova conversa interna" },
      { id: "verLinha",           label: "Ver conversas das linhas onde é operador", sensivel: true },
      { id: "verTodas",           label: "Ver todas as conversas (master)", sensivel: true },
      { id: "responderExterno",   label: "Responder mensagens de contatos externos (WhatsApp)", sensivel: true },
      { id: "broadcast",          label: "Enviar comunicado (broadcast)" },
      { id: "verAnonimosDP",      label: "Ver Fale com DP (mensagens anônimas)", sensivel: true },
      { id: "gerenciarLinhas",    label: "Gerenciar linhas WhatsApp (números, operadores)", sensivel: true },
      { id: "gerenciarContatos",  label: "Gerenciar contatos externos (banco, contador, fornecedor)", sensivel: true },
      { id: "exportar",           label: "Exportar histórico de conversas", sensivel: true },
      { id: "deletar",            label: "Apagar mensagem (soft delete)", sensivel: true },
    ],
  },
  {
    id: "ferramentasCredenciais",
    icon: "key-round",
    label: "Ferramentas e Credenciais",
    desc: "Catálogo de acessos a sistemas externos (iFood, Lalamove, BEES, etc). A permissão pra ENXERGAR cada ferramenta é granular por usuário — quem está no array usuariosAutorizados da ferramenta. Esta permissão só abre o módulo.",
    area: "gestao",
    acoes: [
      { id: "acessar",   label: "Acessar 'Minhas Ferramentas' (vê as ferramentas atribuídas a você)" },
      { id: "gerenciar", label: "Gerenciar todas as ferramentas e quem tem acesso (master)", sensivel: true },
    ],
  },
];

// ─── HELPERS ──────────────────────────────────────────────────────────────

/** Lookup rápido por moduleId. */
export const CATALOGO_POR_MODULO: Record<string, CatalogoModulo> = Object.fromEntries(
  CATALOGO.map(m => [m.id, m])
);

/** Lista todos os ids "moduleId.actionId" (útil pra validação e debug). */
export function listarTodasAcoes(): string[] {
  const out: string[] = [];
  for (const mod of CATALOGO) {
    for (const a of mod.acoes) out.push(`${mod.id}.${a.id}`);
  }
  return out;
}

/** Verifica se um par moduleId+actionId existe no catálogo. */
export function acaoExiste(moduleId: string, actionId: string): boolean {
  return !!CATALOGO_POR_MODULO[moduleId]?.acoes.some(a => a.id === actionId);
}

// ─── INFO DAS ÁREAS (pra agrupar no editor) ──────────────────────────────

export const AREA_INFO: Record<CatalogoModulo["area"], { label: string; icon: string }> = {
  operacao: { label: "Operação", icon: "🍽️" },
  appmise:  { label: "AppMise (em dev)", icon: "📦" },
  time:     { label: "Time", icon: "👥" },
  gestao:   { label: "Gestão", icon: "🏢" },
};
