import type {
  BehavioralPromiseKind,
  ChainedDialogueSession,
  DialogueChoiceOption,
  DialogueSituationKind,
  DialogueTurnMessage,
  GameState,
  NewsArticle,
  Player,
  PlayerAgent,
  PlayerBehavioralPromise,
  PlayerMemoryKind,
} from '../types/game';
import { clamp } from './deterministicRng';
import { isSeniorSquadPlayer } from './playerEligibility';
import { createBehavioralNewsArticle, prependNewsArticles } from './newsEngine';
import { applyMedicalDialogueIntentAdjustment, describePlayerMedicalBehaviorQualitative } from './playerMedicalBehaviorEngine';
import {
  getPersonalityTraits,
  deriveCoachRelationStatus,
  derivePlayerSituationTag,
  deriveSquadStandingLabel,
  recordPlayerMemory,
  computeDressingRoomAtmosphere,
  migrateBehavioralSystemState,
} from './playerBehaviorCore';
import { LEGAL_STATUS_LABELS, evaluatePersonalDisclosureReadiness } from './playerPersonalLifeEngine';
import {
  createInitiativeReferral,
  isPendingSituationStillValid,
  makeInitiativeCooldownKey,
  recordInitiativeCooldown,
  upsertInitiativeReferral,
} from './playerInitiativeEngine';
import {
  deriveAgentProfile,
  isAgentOutreachStillValid,
  makeAgentOutreachCooldownKey,
  recordAgentOutreachCooldown,
} from './agentRelationshipEngine';

/**
 * Multi-turn chained dialogue engine for player situations, agent pitches,
 * personal disclosures, and behavioral promises.
 */

// ============================================================================
// MULTI-TURN CHAINED CONVERSATION ENGINE
// ============================================================================

function getPlayerSituationChoices(
  kind: DialogueSituationKind,
  turn: number,
  player: Player,
  hasBrokenPromises: boolean,
): DialogueChoiceOption[] {
  if (turn === 1) {
    switch (kind) {
      case 'reserva_insatisfeito':
      case 'oportunidade_base':
        return [
          {
            id: 'c_compreensao',
            intent: 'compreensao',
            label: 'Demonstrar compreensão e valorizar o esforço',
            previewHint: 'Acolhe a frustração sem assumir promessa rígida',
          },
          {
            id: 'c_prometer',
            intent: 'prometer_oportunidades',
            label:
              kind === 'oportunidade_base'
                ? 'Prometer integração ao time principal nas próximas rodadas'
                : 'Prometer minutos nas próximas 3 rodadas',
            previewHint: hasBrokenPromises
              ? 'Atenção: há promessa quebrada no histórico'
              : 'Cria compromisso monitorado pelo jogador',
          },
          {
            id: 'c_explicar',
            intent: 'explicar_decisao',
            label: 'Explicar a decisão tática com franqueza',
            previewHint: 'Busca respeito pela clareza e justiça',
          },
          {
            id: 'c_profissionalismo',
            intent: 'profissionalismo',
            label: 'Cobrar profissionalismo e resposta nos treinos',
            previewHint: 'Firmeza direta — pode gerar atrito com perfis temperamentais',
          },
        ];
      case 'promessa_quebrada':
        return [
          {
            id: 'c_compreensao',
            intent: 'compreensao',
            label: 'Assumir a falha e pedir voto de confiança',
            previewHint: 'Tenta reconstruir respeito com sinceridade',
          },
          {
            id: 'c_negociar',
            intent: 'negociar_solucao',
            label: 'Negociar um novo plano claro (ou facilitar saída)',
            previewHint: 'Abre solução realista para ambos os lados',
          },
          {
            id: 'c_explicar',
            intent: 'explicar_decisao',
            label: 'Explicar que o contexto do time mudou',
            previewHint: 'Defende a decisão técnica da comissão',
          },
          {
            id: 'c_profissionalismo',
            intent: 'profissionalismo',
            label: 'Exigir comprometimento acima de interesses pessoais',
            previewHint: 'Postura rígida — alto risco de desgaste',
          },
        ];
      case 'conflito_vestiario':
        return [
          {
            id: 'c_mediar',
            intent: 'mediar',
            label: 'Mediar uma reconciliação entre os envolvidos',
            previewHint: 'Busca baixar a temperatura e preservar o grupo',
          },
          {
            id: 'c_compreensao',
            intent: 'compreensao',
            label: 'Ouvir o lado do jogador com calma',
            previewHint: 'Fortalece vínculo individual, mas pode manter atrito',
          },
          {
            id: 'c_profissionalismo',
            intent: 'profissionalismo',
            label: 'Cobrar disciplina rígida no CT',
            previewHint: 'Enquadra o comportamento em nome do coletivo',
          },
        ];
      case 'vida_pessoal':
        return [
          {
            id: 'c_compreensao',
            intent: 'compreensao',
            label: 'Oferecer apoio humano e respaldo da diretoria',
            previewHint: 'Prioriza o bem-estar e fortalece lealdade',
          },
          {
            id: 'c_negociar',
            intent: 'negociar_solucao',
            label: 'Ajustar rotina de treinos com a comissão técnica',
            previewHint: 'Apoio prático na adaptação temporária',
          },
          {
            id: 'c_profissionalismo',
            intent: 'profissionalismo',
            label: 'Pedir que mantenha o foco total dentro de campo',
            previewHint: 'Tom frio — pode magoar em momentos delicados',
          },
        ];
      case 'ocorrencia_disciplinar':
        return [
          {
            id: 'c_profissionalismo',
            intent: 'profissionalismo',
            label: 'Cobrar postura profissional e responsabilidade com o clube',
            previewHint: 'Marca posição firme diante da ocorrência',
          },
          {
            id: 'c_compreensao',
            intent: 'compreensao',
            label: 'Ouvir a versão do atleta e oferecer acompanhamento interno',
            previewHint: 'Preserva o diálogo institucional com cautela',
          },
          {
            id: 'c_negociar',
            intent: 'negociar_solucao',
            label: 'Combinar medidas preventivas e orientação com o departamento jurídico',
            previewHint: 'Foco em conduta e proteção institucional',
          },
        ];
      case 'substituicao_tensa':
        return [
          {
            id: 'c_explicar',
            intent: 'explicar_decisao',
            label: 'Explicar o motivo tático e físico da substituição',
            previewHint: 'Mostra respeito sem abrir mão da autoridade',
          },
          {
            id: 'c_compreensao',
            intent: 'compreensao',
            label: 'Reconhecer a competitividade e acalmar os ânimos',
            previewHint: 'Abaixa a tensão com atletas de personalidade forte',
          },
          {
            id: 'c_profissionalismo',
            intent: 'profissionalismo',
            label: 'Cobrar respeito às decisões diante do grupo',
            previewHint: 'Marca posição firme — pode provocar reação defensiva',
          },
        ];
      case 'retorno_lesao':
      case 'preocupacao_saude':
        return [
          {
            id: 'c_compreensao',
            intent: 'compreensao',
            label: 'Dar respaldo humano e garantir condução cuidadosa no retorno',
            previewHint: 'Reduz receio e ansiedade preservando a confiança',
          },
          {
            id: 'c_explicar',
            intent: 'explicar_decisao',
            label: 'Explicar o plano gradual junto ao DM e à comissão',
            previewHint: 'Alinha expectativas sobre carga e minutos no retorno',
          },
          {
            id: 'c_negociar',
            intent: 'negociar_solucao',
            label: 'Combinar acompanhamento próximo com médico e fisioterapeuta',
            previewHint: 'Reforça segurança na transição física',
          },
          {
            id: 'c_profissionalismo',
            intent: 'profissionalismo',
            label: 'Cobrar postura firme e paciência na rotina do CT',
            previewHint: 'Pode soar frio para atletas com receio ou frustrados',
          },
        ];
      case 'pedido_emprestimo':
        return [
          {
            id: 'c_negociar',
            intent: 'negociar_solucao',
            label: 'Avaliar opções de empréstimo na janela com a diretoria',
            previewHint: 'Demonstra abertura sem executar empréstimo automático',
          },
          {
            id: 'c_prometer',
            intent: 'prometer_oportunidades',
            label: 'Prometer minutos nas próximas 3 rodadas em vez de emprestar',
            previewHint: hasBrokenPromises
              ? 'Atenção: há promessa quebrada no histórico'
              : 'Mantém o atleta no grupo com compromisso monitorado',
          },
          {
            id: 'c_explicar',
            intent: 'explicar_decisao',
            label: 'Explicar por que o clube precisa mantê-lo no elenco agora',
            previewHint: 'Preserva o planejamento esportivo com transparência',
          },
          {
            id: 'c_profissionalismo',
            intent: 'profissionalismo',
            label: 'Recusar a ideia e cobrar disputa por espaço nos treinos',
            previewHint: 'Decisão firme — pode gerar frustração moderada',
          },
        ];
      case 'pedido_transferencia':
        return [
          {
            id: 'c_negociar',
            intent: 'negociar_solucao',
            label: 'Avaliar o mercado na janela preservando os interesses do clube',
            previewHint: 'Alinha saída possível sem forçar venda imediata',
          },
          {
            id: 'c_compreensao',
            intent: 'compreensao',
            label: 'Ouvir os motivos do desgaste e tentar recuperar o ambiente',
            previewHint: 'Busca reduzir tensão antes de decisão de mercado',
          },
          {
            id: 'c_explicar',
            intent: 'explicar_decisao',
            label: 'Reafirmar que decisões de transferência cabem ao clube',
            previewHint: 'Marca autoridade executiva com transparência',
          },
          {
            id: 'c_profissionalismo',
            intent: 'profissionalismo',
            label: 'Cobrar cumprimento profissional do contrato vigente',
            previewHint: 'Postura rígida — alto risco de atrito em perfis ambiciosos',
          },
        ];
      case 'pedido_renovacao':
        return [
          {
            id: 'c_negociar',
            intent: 'negociar_solucao',
            label: 'Abrir sinalização para negociar renovação nos termos oficiais',
            previewHint: 'Encaminha para a mesa oficial sem alterar salário automaticamente',
          },
          {
            id: 'c_tempo',
            intent: 'pedir_tempo',
            label: 'Pedir tempo até a próxima avaliação do elenco',
            previewHint: 'Mantém governança orçamentária — perfis impacientes podem resistir',
          },
          {
            id: 'c_explicar',
            intent: 'explicar_decisao',
            label: 'Explicar limites financeiros e critérios de renovação do clube',
            previewHint: 'Transparência institucional com controle de folha',
          },
          {
            id: 'c_recusar',
            intent: 'recusar_justificativa',
            label: 'Informar com franqueza que não há plano de renovação agora',
            previewHint: 'Clareza direta — pode reduzir identificação e motivação',
          },
        ];
      case 'sugestao_funcao_tatica':
        return [
          {
            id: 'c_compreensao',
            intent: 'compreensao',
            label: 'Ouvir a sugestão e encaminhar para análise do treinador',
            previewHint: 'Valoriza iniciativa preservando a autoridade técnica',
          },
          {
            id: 'c_explicar',
            intent: 'explicar_decisao',
            label: 'Explicar que a função em campo segue critérios da comissão',
            previewHint: 'Reforça hierarquia tática com respeito',
          },
          {
            id: 'c_profissionalismo',
            intent: 'profissionalismo',
            label: 'Pedir que cumpra a função definida sem questionar',
            previewHint: 'Firmeza direta — pode esfriar o diálogo',
          },
        ];
      case 'apoio_relacao_comissao':
        return [
          {
            id: 'c_compreensao',
            intent: 'compreensao',
            label: 'Acolher o diálogo e reforçar confiança mútua',
            previewHint: 'Favorece reconstrução de clima e respaldo humano',
          },
          {
            id: 'c_negociar',
            intent: 'negociar_solucao',
            label: 'Alinhar expectativas práticas para as próximas rodadas',
            previewHint: 'Cria ambiente construtivo de trabalho',
          },
          {
            id: 'c_profissionalismo',
            intent: 'profissionalismo',
            label: 'Cobrar resposta objetiva nos treinos antes de reaproximação',
            previewHint: 'Pode soar distante em momentos delicados',
          },
        ];
      default:
        return [
          {
            id: 'c_elogiar',
            intent: 'elogiar',
            label: 'Reconhecer dedicação e importância no elenco',
            previewHint: 'Reforça confiança e identificação com o clube',
          },
          {
            id: 'c_explicar',
            intent: 'explicar_decisao',
            label: 'Alinhar expectativas sobre papel no projeto',
            previewHint: 'Clareza sobre espaço e objetivos na temporada',
          },
          {
            id: 'c_prometer',
            intent: 'prometer_oportunidades',
            label:
              player.squadLevel === 'youth'
                ? 'Prometer espaço no profissional em breve'
                : 'Prometer mais oportunidades nos próximos jogos',
            previewHint: 'Assume compromisso cobrado nas próximas rodadas',
          },
          {
            id: 'c_profissionalismo',
            intent: 'profissionalismo',
            label: 'Cobrar evolução e intensidade nos treinos',
            previewHint: 'Pressiona por resposta competitiva',
          },
        ];
    }
  }

  // Turn 2 follow-up choices
  return [
    {
      id: 'c_t2_acordo',
      intent: 'negociar_solucao',
      label: 'Selar acordo claro e virar a página juntos',
      previewHint: 'Busca encerrar com alinhamento construtivo',
    },
    {
      id: 'c_t2_prometer',
      intent: 'prometer_oportunidades',
      label: 'Reforçar compromisso de oportunidades em campo',
      previewHint: 'Registra promessa monitorada se ainda não houver',
    },
    {
      id: 'c_t2_firme',
      intent: 'profissionalismo',
      label: 'Manter a posição firme e cobrar resposta no CT',
      previewHint: 'Autoridade direta antes de encerrar',
    },
    {
      id: 'c_t2_encerrar',
      intent: 'encerrar',
      label: 'Encerrar a conversa por agora',
      previewHint: 'Finaliza o diálogo sem novos compromissos',
    },
  ];
}

function getAgentChoices(
  kind: DialogueSituationKind,
  turn: number,
  outreachKind?: string,
  hasPlayer?: boolean,
  infoRevealed?: boolean,
): DialogueChoiceOption[] {
  if (kind === 'convite_empresario' && turn === 1) {
    return [
      {
        id: 'ag_aceitar',
        intent: 'aceitar_convite',
        label: 'Aceitar convite e estreitar relacionamento',
        previewHint: 'Melhora abertura com o empresário e rede de contatos',
      },
      {
        id: 'ag_tempo',
        intent: 'pedir_tempo',
        label: 'Agradecer e pedir para remarcar após a rodada',
        previewHint: 'Mantém respeito preservando foco no calendário',
      },
      {
        id: 'ag_recusar',
        intent: 'recusar_convite',
        label: 'Recusar educadamente por foco no clube',
        previewHint: 'Mantém independência com impacto leve',
      },
    ];
  }

  if (turn === 1) {
    const choices: DialogueChoiceOption[] = [];
    if (hasPlayer && (outreachKind === 'apresentar_jogador' || outreachKind === 'sondar_renovacao' || outreachKind === 'sugerir_transferencia')) {
      choices.push({
        id: 'ag_negociar',
        intent: 'encaminhar_negociacao',
        label:
          outreachKind === 'sondar_renovacao'
            ? 'Demonstrar interesse e abrir conversa contratual oficial'
            : outreachKind === 'sugerir_transferencia'
              ? 'Avaliar condições de saída com o departamento de futebol'
              : 'Abrir análise para possível negociação oficial',
        previewHint: 'Mantém o fluxo oficial de negociação sem fechar termos no diálogo',
      });
    } else {
      choices.push({
        id: 'ag_negociar',
        intent: 'negociar_solucao',
        label: 'Mostrar abertura para construir uma solução conjunta',
        previewHint: 'Aproxima o representante preservando interesses do clube',
      });
    }
    if (!infoRevealed) {
      choices.push({
        id: 'ag_info',
        intent: 'solicitar_informacoes',
        label: 'Pedir detalhes concretos e origem da informação',
        previewHint: 'Testa a credibilidade do empresário e revela novos dados',
      });
    }
    choices.push(
      {
        id: 'ag_tempo',
        intent: 'pedir_tempo',
        label: 'Pedir tempo para consultar comissão técnica e finanças',
        previewHint: 'Prudência executiva — agentes impacientes podem pressionar',
      },
      {
        id: 'ag_limites',
        intent: 'estabelecer_limites',
        label: 'Estabelecer limites claros e reafirmar a política do clube',
        previewHint: 'Protege o orçamento — agentes comerciais podem endurecer',
      },
    );
    return choices;
  }

  if (turn === 2) {
    return [
      {
        id: 'ag_t2_contra',
        intent: 'contraproposta',
        label: 'Apresentar contraproposta dentro do teto do clube',
        previewHint: 'Busca meio-termo realista respeitando o caixa',
      },
      {
        id: 'ag_t2_explicar',
        intent: 'explicar_decisao',
        label: 'Detalhar o planejamento esportivo e o papel do atleta',
        previewHint: 'Valoriza transparência — mais forte com perfis de carreira',
      },
      {
        id: 'ag_t2_recusar',
        intent: 'recusar_justificativa',
        label: 'Recusar com justificativa institucional e encerrar',
        previewHint: 'Decisão firme com explicação clara',
      },
      {
        id: 'ag_t2_limites',
        intent: 'estabelecer_limites',
        label: 'Reforçar que não faremos leilão nem promessas vazias',
        previewHint: 'Alta firmeza — testa paciência do agente',
      },
    ];
  }

  // Turn 3 — closing round (never allows infinite loops)
  return [
    {
      id: 'ag_t3_acordo',
      intent: hasPlayer ? 'encaminhar_negociacao' : 'negociar_solucao',
      label: hasPlayer
        ? 'Encaminhar tratativa para a mesa oficial e encerrar'
        : 'Manter canal aberto para a próxima janela',
      previewHint: 'Conclui a conversa com encaminhamento claro',
    },
    {
      id: 'ag_t3_recusar',
      intent: 'recusar_justificativa',
      label: 'Encerrar recusando as condições apresentadas',
      previewHint: 'Fecha sem acordo e registra postura do clube',
    },
    {
      id: 'ag_t3_encerrar',
      intent: 'encerrar',
      label: 'Encerrar conversa por agora',
      previewHint: 'Finaliza imediatamente',
    },
  ];
}

export function startChainedDialogue(
  state: GameState,
  params: {
    targetType: 'player' | 'agent';
    entityId: string;
    situationId?: string;
    situationKind?: DialogueSituationKind;
    relatedPlayerId?: string;
  },
): { state: GameState; session: ChainedDialogueSession | null; error?: string } {
  const migrated = migrateBehavioralSystemState(state);
  const system = migrated.behaviorSystem!;
  const userClub = migrated.clubs[migrated.userClubId];

  if (params.targetType === 'player') {
    const player = migrated.players[params.entityId];
    if (!player || player.clubId !== userClub.id || !player.behavior) {
      return { state: migrated, session: null, error: 'Atleta indisponível para conversa.' };
    }

    const pending = params.situationId
      ? system.pendingSituations.find((s) => s.id === params.situationId)
      : system.pendingSituations.find((s) => s.entityId === player.id && !s.resolved);

    if (params.situationId && !pending) {
      return {
        state: migrated,
        session: null,
        error: 'Esta solicitação não está mais disponível.',
      };
    }
    if (pending) {
      const validity = isPendingSituationStillValid(migrated, pending);
      if (!validity.valid) {
        return {
          state: migrated,
          session: null,
          error: validity.reason || 'Esta solicitação não é mais válida.',
        };
      }
    }

    const kind: DialogueSituationKind =
      params.situationKind ||
      pending?.kind ||
      (player.behavior.personalLife.activeEffect?.sentiment === 'negativo'
        ? 'vida_pessoal'
        : player.behavior.coachRelation.consecutiveBenchRounds >= 3
          ? 'reserva_insatisfeito'
          : 'iniciativa_treinador');

    const relatedPlayerId = params.relatedPlayerId || pending?.relatedPlayerId;
    const relatedPlayer = relatedPlayerId ? migrated.players[relatedPlayerId] : undefined;
    const traits = getPersonalityTraits(player);
    const brokenMemory = player.behavior.memories.find((m) => m.kind === 'promessa_quebrada');
    const positiveMemory = player.behavior.memories.find(
      (m) => m.kind === 'promessa_cumprida' || m.kind === 'reconciliacao',
    );

    let openingText: string;
    let title: string;
    const initiatedBy: 'character' | 'manager' = pending ? 'character' : 'manager';

    if (kind === 'reserva_insatisfeito') {
      title = 'Cobrança por mais minutos';
      openingText =
        traits.temperament <= 45
          ? `Com todo respeito, estou treinando bem e mal entro nos jogos. Não vim para ficar assistindo do banco. Quero saber qual é a real comigo.`
          : `Presidente, vim conversar com franqueza. Sinto que posso ajudar muito mais em campo e fico inquieto vendo as rodadas passarem sem sequência.`;
    } else if (kind === 'promessa_quebrada') {
      title = 'Promessa não cumprida';
      openingText = `A gente tinha combinado um caminho e o prazo passou sem acontecer. Para mim palavra vale muito — como vou confiar no que vem pela frente agora?`;
    } else if (kind === 'conflito_vestiario') {
      title = 'Mediação de atrito no CT';
      openingText = `O clima com ${relatedPlayer?.name || 'o companheiro'} esquentou no treino. Não quero prejudicar o ${userClub.shortName}, mas também não vou engolir falta de respeito quieto.`;
    } else if (kind === 'vida_pessoal') {
      const activeLife = player.behavior.personalLife.activeEffect;
      const eventKind = activeLife?.kind ?? 'problema_familiar';
      const readiness = evaluatePersonalDisclosureReadiness(player, eventKind, {
        privacy: activeLife?.privacy,
      });
      if (!readiness.acceptsConversation && initiatedBy === 'manager') {
        const refusedPlayer = recordPlayerMemory(player, {
          id: `mem_refuse_${migrated.season}_${migrated.currentRound}_${player.id}_${eventKind}`,
          season: migrated.season,
          round: migrated.currentRound,
          kind: 'conversa',
          summary: `Preferiu não aprofundar assunto pessoal (${activeLife?.label || 'vida particular'}) em conversa com a diretoria.`,
          sentiment: readiness.reactionTone === 'irritacao' ? 'negativo' : 'neutro',
          impactWeight: 4,
        });
        return {
          state: {
            ...migrated,
            players: { ...migrated.players, [refusedPlayer.id]: refusedPlayer },
          },
          session: null,
          error: readiness.refusalReason || `${player.name} preferiu não tratar desse assunto pessoal agora.`,
        };
      }
      title = `Apoio pessoal · ${activeLife?.label || 'Momento fora de campo'}`;
      if (readiness.opennessLevel === 'aberto') {
        openingText = `Agradeço muito por abrir espaço para conversar. ${activeLife?.summary || 'Estou atravessando uma fase pessoal intensa fora de campo'} e confio no ${userClub.shortName} para atravessar isso bem.`;
      } else if (readiness.opennessLevel === 'cauteloso') {
        openingText = `Aceitei conversar porque sei que o clube acompanha minha rotina, mas prefiro não entrar em todos os detalhes. ${activeLife?.label ? `Sobre "${activeLife.label.toLowerCase()}", ` : ''}estou tentando resolver isso com calma fora do CT.`;
      } else {
        openingText =
          readiness.reactionTone === 'irritacao'
            ? `Sendo direto: não gosto de trazer minha vida pessoal para dentro do clube. Sei o que preciso fazer em campo.`
            : `Prefiro resolver questões pessoais com ${readiness.preferredConfidant === 'empresario' ? 'meu empresário' : 'minha família'}, mas agradeço o contato.`;
      }
    } else if (kind === 'ocorrencia_disciplinar') {
      const activeLife = player.behavior.personalLife.activeEffect;
      const legalStatus = activeLife?.legalStatus ?? 'nenhum';
      title = `Acompanhamento interno · ${activeLife?.label || 'Ocorrência fora de campo'}`;
      if (legalStatus === 'suspeita' || legalStatus === 'investigacao' || legalStatus === 'acusacao') {
        openingText =
          traits.temperament <= 44
            ? `Quero deixar claro que o caso ainda está em apuração e não aceito ser julgado antes da hora. Meu advogado está acompanhando tudo.`
            : `Estou ciente da repercussão e sei que o clube precisa acompanhar. A situação ainda está ${LEGAL_STATUS_LABELS[legalStatus]} e estou colaborando com as orientações.`;
      } else if (traits.professionalism >= 60) {
        openingText = `Reconheço que a situação fora de campo não foi ideal e estou aqui para ouvir a posição do clube.`;
      } else if (traits.temperament <= 45) {
        openingText = `Acho que estão aumentando o que aconteceu fora do meu horário de trabalho, mas vou ouvir o que você tem a dizer.`;
      } else {
        openingText = `Sei que o episódio chamou atenção. Não quis prejudicar o ambiente no ${userClub.shortName}.`;
      }
    } else if (kind === 'substituicao_tensa') {
      title = 'Reação após substituição';
      openingText = `Saí de cabeça quente no último jogo porque sentia que ainda podia decidir. Não gostei de sair tão cedo e queria entender o motivo.`;
    } else if (kind === 'oportunidade_base') {
      title = 'Espaço no elenco profissional';
      openingText = `Tenho me dedicado todos os dias na base e sinto que estou pronto para treinar ou ter minutos no profissional. O clube vê esse passo próximo?`;
    } else if (kind === 'retorno_lesao' || kind === 'preocupacao_saude') {
      const medView = describePlayerMedicalBehaviorQualitative(player);
      title =
        kind === 'retorno_lesao'
          ? 'Planejamento de retorno pós-lesão'
          : 'Conversa sobre condição física e recuperação';
      openingText =
        medView.toneHint === 'cauteloso'
          ? `Quero ajudar o ${userClub.shortName}, mas estou sendo sincero: depois dos episódios recentes no DM, ainda sinto receio de forçar antes da hora. Preciso sentir segurança nesse processo.`
          : medView.toneHint === 'frustrado'
            ? `Ficar de fora assistindo aos jogos pesa muito para mim. Quero saber como vamos conduzir esse período para eu voltar forte e ajudar de verdade.`
            : medView.toneHint === 'ansioso'
              ? `Já me sinto com muita vontade de voltar a jogar logo. Sei que o DM recomenda calma, mas quero entender qual é o plano real para os meus minutos.`
              : `Agradeço o espaço para conversar sobre minha recuperação e o retorno gradual ao elenco.`;
    } else if (kind === 'pedido_emprestimo') {
      title = 'Solicitação de empréstimo';
      openingText = `Quero crescer e ajudar o ${userClub.shortName} no futuro, mas ficar parado sem minutos atrasa minha evolução. Vocês aceitam avaliar um empréstimo na janela para eu ganhar ritmo?`;
    } else if (kind === 'pedido_transferencia') {
      title = 'Conversa sobre desejo de transferência';
      openingText =
        brokenMemory || player.behavior.coachRelation.status === 'rompido'
          ? `Chegou a hora de ser sincero: do jeito que as coisas foram conduzidas, não vejo mais clima para seguir aqui. Quero pedir que a diretoria ouça propostas por mim.`
          : `Respeito muito o ${userClub.shortName}, mas estou inquieto com meu espaço e minha carreira. Gostaria de saber se o clube aceita avaliar uma saída na janela.`;
    } else if (kind === 'pedido_renovacao') {
      title = 'Interesse em renovação contratual';
      openingText =
        traits.loyalty >= 68
          ? `Meu contrato está entrando na reta final e minha prioridade é ouvir o ${userClub.shortName}. Gostaria de entender se vocês têm interesse em renovar e dar estabilidade para a minha família.`
          : `Como meu vínculo está acabando, preciso planejar os próximos passos da minha carreira. Podemos conversar sobre uma possível renovação?`;
    } else if (kind === 'sugestao_funcao_tatica') {
      title = 'Sugestão de função em campo';
      openingText = `Sei que a escalação e a tática são sempre decisão do treinador, mas queria compartilhar uma leitura respeitosa: sinto que posso render ainda mais se a comissão considerar ajustar minha função em campo.`;
    } else if (kind === 'apoio_relacao_comissao') {
      const hasNegPersonal = player.behavior.personalLife.activeEffect?.sentiment === 'negativo';
      title = hasNegPersonal
        ? 'Pedido de apoio em momento delicado'
        : 'Reaproximação com a comissão';
      openingText = hasNegPersonal
        ? `Estou passando por um episódio pessoal que tem pesado na minha rotina. Vim conversar aberto porque quero apoio do clube para manter o foco no trabalho.`
        : `Percebi que nossa relação esfriou nas últimas semanas. Não quero deixar o desgaste crescer — prefiro conversar de frente para alinhar as coisas e ajudar o grupo.`;
    } else {
      title = `Alinhamento individual · ${player.name}`;
      if (brokenMemory) {
        openingText = `Pode falar. Ainda tenho na memória aquela promessa que não se cumpriu (${brokenMemory.summary.toLowerCase()}), então prefiro uma conversa bem direta hoje.`;
      } else if (positiveMemory) {
        openingText = `Sempre bom conversar com vocês. Lembro bem de como cumpriram o que combinamos antes, então estou aberto para ouvir o que pensam para as próximas rodadas.`;
      } else if (traits.loyalty >= 75) {
        openingText = `Estou sempre à disposição pelo ${userClub.shortName}. O que você gostaria de alinhar comigo nesta semana?`;
      } else {
        openingText = `Vamos conversar. Como a diretoria e a comissão avaliam meu momento atual no elenco?`;
      }
    }

    const session: ChainedDialogueSession = {
      id: `dlg_${player.id}_${migrated.season}_${migrated.currentRound}_${Date.now()}`,
      targetType: 'player',
      entityId: player.id,
      entityName: player.name,
      entitySubtitle:
        player.squadLevel === 'youth'
          ? `Base (${player.youthCategory?.toUpperCase() || 'SUB-20'}) · ${player.position}`
          : `${player.position} · ${player.age} anos · ${player.behavior.coachRelation.statusLabel}`,
      relatedPlayerId,
      situationKind: kind,
      situationId: pending?.id,
      initiatedBy,
      title,
      season: migrated.season,
      round: migrated.currentRound,
      turn: 1,
      maxTurns: 2,
      status: 'ativa',
      messages: [
        {
          id: `msg_open_${Date.now()}`,
          turn: 1,
          sender: 'character',
          senderName: player.name,
          text: openingText,
        },
      ],
      availableChoices: getPlayerSituationChoices(kind, 1, player, Boolean(brokenMemory)),
      chosenIntents: [],
      expiresRound: pending?.expiresRound ?? migrated.currentRound + 3,
      suggestedNegotiationPlayerId:
        kind === 'pedido_renovacao' || kind === 'pedido_emprestimo' || kind === 'pedido_transferencia'
          ? player.id
          : undefined,
      suggestedNegotiationMode:
        kind === 'pedido_renovacao'
          ? 'renewal'
          : kind === 'pedido_emprestimo'
            ? 'loan'
            : kind === 'pedido_transferencia'
              ? 'transfer'
              : undefined,
    };

    return {
      state: {
        ...migrated,
        behaviorSystem: {
          ...system,
          activeDialogues: {
            ...system.activeDialogues,
            [player.id]: session,
          },
        },
      },
      session,
    };
  }

  // Agent chained dialogue
  const agent: PlayerAgent | undefined = migrated.negotiations?.agents?.[params.entityId];
  if (!agent) {
    return { state: migrated, session: null, error: 'Empresário não encontrado.' };
  }
  const outreach = params.situationId
    ? system.agentOutreaches.find((o) => o.id === params.situationId)
    : system.agentOutreaches.find((o) => o.agentId === agent.id && o.status === 'pendente');

  if (params.situationId && !outreach) {
    return {
      state: migrated,
      session: null,
      error: 'Este contato do empresário não está mais disponível.',
    };
  }
  if (outreach) {
    const validity = isAgentOutreachStillValid(migrated, outreach);
    if (!validity.valid) {
      return {
        state: migrated,
        session: null,
        error: validity.reason || 'Este contato do empresário não é mais válido.',
      };
    }
  }

  const profile = deriveAgentProfile(agent);
  const kind: DialogueSituationKind =
    outreach?.kind === 'convite_social' ? 'convite_empresario' : 'abordagem_empresario';
  const relatedPlayerId = params.relatedPlayerId || outreach?.playerId;
  const relatedPlayer = relatedPlayerId ? migrated.players[relatedPlayerId] : undefined;
  const agRelRecord = migrated.negotiations?.agentRelations?.[agent.id];
  const agRel = agRelRecord?.score ?? 55;
  const hasBrokenHistory = (agRelRecord?.promisesBroken ?? 0) > 0;
  const hasGoodHistory = (agRelRecord?.completedDeals ?? 0) > 0 || (agRelRecord?.promisesKept ?? 0) > 0;

  let openingText: string;
  if (outreach?.kind === 'convite_social') {
    openingText = `Olá, Presidente. Estou reunindo dirigentes e parceiros de mercado esta semana e seria ótimo contar com o ${userClub.shortName} para fortalecer a ponte da ${agent.agencyName}.`;
  } else if (outreach?.kind === 'apresentar_jogador' && relatedPlayer) {
    openingText =
      profile.archetype === 'comercial_agressivo'
        ? `Trago uma oportunidade quente: ${relatedPlayer.name} (${relatedPlayer.position}, ${relatedPlayer.age} anos). Já há outros interessados sondando, então vale o ${userClub.shortName} avaliar rápido.`
        : `Pensei no ${userClub.shortName} para ${relatedPlayer.name} (${relatedPlayer.position}, ${relatedPlayer.age} anos). Acredito que encaixa no projeto esportivo de vocês.`;
  } else if (outreach?.kind === 'sondar_renovacao' && relatedPlayer) {
    openingText =
      profile.archetype === 'conciliador'
        ? `O vínculo de ${relatedPlayer.name} entra na reta final e a prioridade dele é ouvir o ${userClub.shortName} com calma. Podemos abrir a conversa de renovação?`
        : `Com o contrato de ${relatedPlayer.name} acabando, preciso definir o futuro dele. O ${userClub.shortName} vai apresentar proposta de renovação ou devo ouvir o mercado?`;
  } else if (outreach?.kind === 'interesse_mercado' && relatedPlayer) {
    openingText = `Quero ser direto: recebi consultas sobre ${relatedPlayer.name}${outreach.interestedClubName ? `, incluindo sondagem ligada ao ${outreach.interestedClubName}` : ''}. Quero saber como o clube avalia o cenário.`;
  } else if (outreach?.kind === 'alerta_insatisfacao' && relatedPlayer) {
    openingText = hasBrokenHistory
      ? `Já tivemos promessas que não saíram do papel antes, e agora ${relatedPlayer.name} está claramente desgastado. Preciso de uma resposta concreta da diretoria.`
      : `Falei com ${relatedPlayer.name} nesta semana e ele está preocupado com o rumo no clube. Vim buscar um alinhamento claro antes que o ambiente piore.`;
  } else if (outreach?.kind === 'sugerir_transferencia' && relatedPlayer) {
    openingText = `Precisamos ser pragmáticos sobre ${relatedPlayer.name}. O mercado já me procurou e, se ele não tiver espaço real aqui, talvez seja hora de trabalhar uma saída organizada.`;
  } else if (outreach?.kind === 'questionar_situacao' && relatedPlayer) {
    openingText = `Estou acompanhando de perto a situação de ${relatedPlayer.name}. Ele quer ajudar, mas sente falta de sequência. Qual é o plano real do clube?`;
  } else if (hasBrokenHistory || agRel <= 42) {
    openingText = `Espero que desta vez tenhamos clareza objetiva. Nosso histórico recente deixou desconfiança na ${agent.agencyName}, mas estou ouvindo.`;
  } else if (hasGoodHistory || agRel >= 68) {
    openingText = `Sempre bom conversar com o ${userClub.shortName}. Temos histórico positivo e valorizo transparência — qual tema quer tratar hoje?`;
  } else {
    openingText = `Boa tarde, Presidente. A ${agent.agencyName} (${profile.archetypeLabel.toLowerCase()}) está atenta ao mercado. Em que posso ajudar?`;
  }

  const agentSuggestedMode: ChainedDialogueSession['suggestedNegotiationMode'] = !relatedPlayer
    ? undefined
    : outreach?.kind === 'sondar_renovacao'
      ? 'renewal'
      : outreach?.kind === 'sugerir_transferencia' ||
          outreach?.kind === 'apresentar_jogador' ||
          outreach?.kind === 'interesse_mercado'
        ? 'transfer'
        : undefined;

  const session: ChainedDialogueSession = {
    id: `dlg_ag_${agent.id}_${migrated.season}_${migrated.currentRound}_${Date.now()}`,
    targetType: 'agent',
    entityId: agent.id,
    entityName: agent.name,
    entitySubtitle: `${agent.agencyName} · ${profile.archetypeLabel}`,
    relatedPlayerId: relatedPlayer?.id,
    situationKind: kind,
    situationId: outreach?.id,
    initiatedBy: outreach ? 'character' : 'manager',
    title: outreach ? outreach.headline : `Reunião com ${agent.name}`,
    season: migrated.season,
    round: migrated.currentRound,
    turn: 1,
    maxTurns: kind === 'convite_empresario' ? 2 : 3,
    status: 'ativa',
    messages: [
      {
        id: `msg_ag_open_${Date.now()}`,
        turn: 1,
        sender: 'character',
        senderName: agent.name,
        text: openingText,
      },
    ],
    availableChoices: getAgentChoices(kind, 1, outreach?.kind, Boolean(relatedPlayer), false),
    chosenIntents: [],
    expiresRound: outreach?.expiresRound ?? migrated.currentRound + 3,
    suggestedNegotiationPlayerId: agentSuggestedMode ? relatedPlayer?.id : undefined,
    suggestedNegotiationMode: agentSuggestedMode,
    infoRevealed: false,
  };

  return {
    state: {
      ...migrated,
      behaviorSystem: {
        ...system,
        activeDialogues: {
          ...system.activeDialogues,
          [agent.id]: session,
        },
      },
    },
    session,
  };
}

export function advanceChainedDialogueTurn(
  state: GameState,
  entityId: string,
  choiceId: string,
): { state: GameState; session: ChainedDialogueSession | null; impactSummary: string } {
  const migrated = migrateBehavioralSystemState(state);
  const system = migrated.behaviorSystem!;
  const session = system.activeDialogues[entityId];
  if (!session || session.status !== 'ativa') {
    return { state: migrated, session: session || null, impactSummary: '' };
  }

  const choice = session.availableChoices.find((c) => c.id === choiceId);
  if (!choice) {
    return { state: migrated, session, impactSummary: '' };
  }

  const isClosing =
    choice.intent === 'encerrar' ||
    choice.intent === 'recusar_justificativa' ||
    choice.intent === 'encaminhar_negociacao' ||
    session.turn >= session.maxTurns;
  const nextTurn = session.turn + 1;

  // Reject expired conversations before executing any mutation
  if (
    session.expiresRound !== undefined &&
    migrated.currentRound > session.expiresRound &&
    migrated.season >= session.season
  ) {
    const expiredSession: ChainedDialogueSession = {
      ...session,
      status: 'concluida',
      availableChoices: [],
      outcomeSummary: 'Conversa expirada — nenhuma alteração foi aplicada.',
    };
    return {
      state: {
        ...migrated,
        behaviorSystem: {
          ...system,
          activeDialogues: {
            ...system.activeDialogues,
            [entityId]: expiredSession,
          },
        },
      },
      session: expiredSession,
      impactSummary: expiredSession.outcomeSummary || '',
    };
  }

  // Revalidate linked pending situation before executing any resolution mutation
  if (session.targetType === 'player' && session.situationId) {
    const linkedSit = system.pendingSituations.find((s) => s.id === session.situationId);
    if (linkedSit) {
      const validity = isPendingSituationStillValid(migrated, linkedSit);
      if (!validity.valid) {
        const closedInvalid: ChainedDialogueSession = {
          ...session,
          status: 'concluida',
          availableChoices: [],
          outcomeSummary: validity.reason || 'Solicitação invalidada antes da resolução.',
        };
        return {
          state: {
            ...migrated,
            behaviorSystem: {
              ...system,
              activeDialogues: {
                ...system.activeDialogues,
                [entityId]: closedInvalid,
              },
            },
          },
          session: closedInvalid,
          impactSummary: closedInvalid.outcomeSummary || '',
        };
      }
    }
  }

  // Revalidate linked agent outreach before executing any resolution mutation
  if (session.targetType === 'agent' && session.situationId) {
    const linkedOutreach = system.agentOutreaches.find((o) => o.id === session.situationId);
    if (linkedOutreach) {
      const validity = isAgentOutreachStillValid(migrated, linkedOutreach);
      if (!validity.valid) {
        const closedInvalid: ChainedDialogueSession = {
          ...session,
          status: 'concluida',
          availableChoices: [],
          outcomeSummary: validity.reason || 'Contato do empresário invalidado antes da resolução.',
        };
        return {
          state: {
            ...migrated,
            behaviorSystem: {
              ...system,
              activeDialogues: {
                ...system.activeDialogues,
                [entityId]: closedInvalid,
              },
            },
          },
          session: closedInvalid,
          impactSummary: closedInvalid.outcomeSummary || '',
        };
      }
    }
  }

  const userClub = migrated.clubs[migrated.userClubId];
  const managerName = migrated.owner.name;
  const nextPlayers = { ...migrated.players };
  const nextPlayerTrust = { ...(migrated.playerTrust || {}) };
  let nextNegotiations = migrated.negotiations ? { ...migrated.negotiations } : undefined;
  const dr = {
    ...system.dressingRooms[userClub.id],
    relations: [...(system.dressingRooms[userClub.id]?.relations || [])],
  };
  let generatedNews: NewsArticle | null = null;

  const managerMsg: DialogueTurnMessage = {
    id: `msg_mgr_${Date.now()}_${session.turn}`,
    turn: session.turn,
    sender: 'manager',
    senderName: managerName,
    text: choice.label,
  };

  let characterReply: string;
  let toneTag: string;
  let impactSummary: string;
  let nextInfoRevealed = session.infoRevealed ?? false;
  let nextInitiativeReferrals = system.initiativeReferrals;

  if (session.targetType === 'player') {
    let player = nextPlayers[entityId];
    const playerBeforeDialogue = player;
    if (!player || !player.behavior) {
      return { state: migrated, session: null, impactSummary: '' };
    }
    const traits = getPersonalityTraits(player);
    const rel = { ...player.behavior.coachRelation };
    const hasBrokenPromise = player.behavior.memories.some((m) => m.kind === 'promessa_quebrada');
    let moraleDelta = 0;
    let trustDelta = 0;
    let respectDelta = 0;
    let fairnessDelta = 0;
    let projectDelta = 0;
    let createdPromise: PlayerBehavioralPromise | null = null;
    let memorySummary = '';
    let memoryKind: PlayerMemoryKind = 'conversa';
    let memorySentiment: 'positivo' | 'neutro' | 'negativo' = 'neutro';

    switch (choice.intent) {
      case 'compreensao':
        if (session.situationKind === 'vida_pessoal') {
          const isReserved = traits.sociability < 46 || rel.trust < 48;
          if (isReserved) {
            trustDelta = 3;
            respectDelta = 4;
            projectDelta = 2;
            moraleDelta = 2;
            toneTag = 'Discreto';
            characterReply = `Agradeço por respeitar meu espaço. Prefiro manter esse tema fora do vestiário e seguir focado no trabalho.`;
            memorySummary = 'Valorizou a discrição do clube ao tratar um tema pessoal de forma reservada.';
            memorySentiment = 'positivo';
          } else {
            trustDelta = 9;
            respectDelta = 6;
            projectDelta = 6;
            moraleDelta = 5;
            toneTag = 'Acolhedor';
            characterReply = `Obrigado mesmo por entender o momento humano além do campo. Esse respaldo faz toda a diferença para eu retribuir ao ${userClub.shortName}.`;
            memorySummary = 'Sentiu forte apoio humano do clube em um momento pessoal delicado.';
            memorySentiment = 'positivo';
          }
        } else if (session.situationKind === 'ocorrencia_disciplinar') {
          trustDelta = traits.loyalty >= 60 ? 5 : 2;
          respectDelta = 4;
          moraleDelta = 2;
          toneTag = 'Cauteloso';
          characterReply =
            traits.temperament <= 44
              ? `Pelo menos vocês me ouviram antes de sair tirando conclusão. Vou resolver isso fora de campo.`
              : `Agradeço pela postura equilibrada do clube. Vou seguir todas as orientações internas.`;
          memorySummary = 'Sentiu que o clube adotou postura cautelosa ao ouvir sua versão em ocorrência fora de campo.';
          memorySentiment = 'neutro';
        } else if (session.situationKind === 'retorno_lesao' || session.situationKind === 'preocupacao_saude') {
          trustDelta = 7;
          respectDelta = 5;
          projectDelta = 4;
          moraleDelta = 3;
          toneTag = 'Apoiado';
          characterReply = `Saber que o clube pensa no meu físico além do próximo jogo me dá tranquilidade. Vou respeitar cada etapa para voltar confiante.`;
          memoryKind = 'saude';
          memorySummary = 'Sentiu respaldo da diretoria e comissão durante recuperação/retorno pós-lesão.';
          memorySentiment = 'positivo';
        } else if (traits.temperament <= 44 && session.situationKind === 'promessa_quebrada') {
          trustDelta = 3;
          respectDelta = 4;
          moraleDelta = 2;
          toneTag = 'Cauteloso';
          characterReply = `Valorizo você assumir o erro em vez de inventar desculpa, mas vou precisar ver atitude prática nas próximas semanas.`;
          memorySummary = 'Aceitou pedido de desculpas após promessa quebrada, mas segue em alerta.';
          memorySentiment = 'neutro';
        } else if (session.situationKind === 'sugestao_funcao_tatica') {
          trustDelta = 5;
          respectDelta = 6;
          fairnessDelta = 5;
          moraleDelta = 3;
          toneTag = 'Ouvido';
          characterReply = `Obrigado por escutar. Vou continuar cumprindo o que o treinador pedir e fico feliz por saber que minha leitura será analisada.`;
          memorySummary = 'Sentiu respeito ao sugerir ajuste de função tática à comissão.';
          memorySentiment = 'positivo';
        } else if (session.situationKind === 'apoio_relacao_comissao') {
          trustDelta = 7;
          respectDelta = 5;
          projectDelta = 5;
          moraleDelta = 4;
          toneTag = 'Acolhido';
          characterReply = `Essa conversa tirou um peso das costas. Pode contar com meu comprometimento total com o grupo e com a comissão.`;
          memoryKind = 'reconciliacao';
          memorySummary = 'Recebeu apoio e fortaleceu a relação com a comissão técnica.';
          memorySentiment = 'positivo';
        } else {
          trustDelta = 5;
          fairnessDelta = 4;
          moraleDelta = 3;
          toneTag = 'Receptivo';
          characterReply = `Bom ouvir que vocês acompanham meu esforço no dia a dia. Vou continuar focado para estar pronto quando surgir a brecha.`;
          memorySummary = 'Teve conversa aberta com o comando e saiu sentindo-se ouvido.';
          memorySentiment = 'positivo';
        }
        break;

      case 'profissionalismo':
        if (session.situationKind === 'vida_pessoal') {
          if (traits.professionalism >= 78 && traits.temperament >= 58) {
            trustDelta = -2;
            respectDelta = 2;
            moraleDelta = -1;
            toneTag = 'Contido';
            characterReply = `Entendo o lado profissional do clube. Vou tentar separar as coisas, embora não seja simples neste momento.`;
            memorySummary = 'Ouviu cobrança por foco durante fase pessoal e respondeu com contenção.';
            memorySentiment = 'neutro';
          } else {
            trustDelta = -10;
            respectDelta = -6;
            moraleDelta = -6;
            toneTag = 'Magoado';
            characterReply = `Eu sei das minhas obrigações, mas esperava um mínimo de sensibilidade num momento difícil. Vou cumprir meu contrato, mas isso marca.`;
            memorySummary = 'Sentiu frieza do comando ao compartilhar uma dificuldade pessoal.';
            memorySentiment = 'negativo';
          }
        } else if (session.situationKind === 'ocorrencia_disciplinar') {
          if (traits.professionalism >= 62 && traits.temperament >= 50) {
            respectDelta = 5;
            trustDelta = 1;
            moraleDelta = -1;
            toneTag = 'Responsável';
            characterReply = `Justo. Sei da responsabilidade de vestir a camisa do ${userClub.shortName} e não vou repetir esse erro.`;
            memorySummary = 'Aceitou cobrança disciplinar com maturidade após ocorrência fora de campo.';
            memorySentiment = 'neutro';
          } else {
            trustDelta = -7;
            respectDelta = -4;
            moraleDelta = -4;
            toneTag = 'Defensivo';
            characterReply = `Não acho justo me tratarem como culpado de tudo só por causa da repercussão. Vou seguir treinando, mas não gostei do tom.`;
            memorySummary = 'Reagiu na defensiva a cobrança disciplinar firme.';
            memorySentiment = 'negativo';
          }
        } else if (
          (session.situationKind === 'retorno_lesao' || session.situationKind === 'preocupacao_saude') &&
          traits.professionalism < 76
        ) {
          trustDelta = -6;
          fairnessDelta = -4;
          moraleDelta = -4;
          toneTag = 'Inseguro';
          characterReply = `Estou me esforçando todo dia para voltar bem. Esperava mais compreensão sobre o que passei no DM em vez de cobrança fria.`;
          memoryKind = 'saude';
          memorySummary = 'Sentiu pouca compreensão sobre sua condição física em conversa pós-lesão.';
          memorySentiment = 'negativo';
        } else if (traits.professionalism >= 72 && traits.temperament >= 55) {
          respectDelta = 6;
          trustDelta = 2;
          moraleDelta = 2;
          toneTag = 'Profissional';
          characterReply = `Justo. Cobrança faz parte de clube grande — vou responder trabalhando ainda mais forte no CT.`;
          memorySummary = 'Reagiu com maturidade a uma cobrança direta por profissionalismo.';
          memorySentiment = 'positivo';
        } else {
          // Backfires on temperamental / vain / low-professionalism players!
          trustDelta = -8;
          fairnessDelta = -7;
          moraleDelta = -5;
          toneTag = 'Defensivo';
          characterReply = `Fácil cobrar profissionalismo quando não é você ficando de fora sem explicação. Essa postura só afasta o grupo.`;
          memorySummary = 'Reagiu mal a uma cobrança ríspida e aumentou o desgaste com o comando.';
          memorySentiment = 'negativo';
        }
        break;

      case 'prometer_oportunidades': {
        if (hasBrokenPromise) {
          trustDelta = -3;
          fairnessDelta = -2;
          moraleDelta = -1;
          toneTag = 'Desconfiado';
          characterReply = `Você já prometeu antes e não cumpriu. Vou cobrar em campo, mas não espere que eu acredite só na palavra desta vez.`;
          memorySummary = 'Recebeu nova promessa com ceticismo por causa de histórico quebrado.';
          memorySentiment = 'negativo';
        } else {
          trustDelta = 7;
          fairnessDelta = 6;
          moraleDelta = 5;
          toneTag = 'Motivado';
          characterReply =
            player.squadLevel === 'youth'
              ? `É tudo o que eu queria ouvir! Vou dar a vida nos treinos para honrar essa chance no profissional.`
              : `Combinado. Vou corresponder quando entrar — só peço que cumpram o que está sendo dito aqui.`;
          memoryKind = 'promessa_feita';
          memorySummary =
            player.squadLevel === 'youth'
              ? 'Recebeu promessa de espaço no profissional nas próximas rodadas.'
              : 'Recebeu promessa de oportunidades nas próximas 3 rodadas.';
          memorySentiment = 'positivo';
        }
        const canMakeOpportunityPromise =
          !player.isTransferListed &&
          !player.activeLoan &&
          migrated.totalRounds - migrated.currentRound >= 2;
        if (
          canMakeOpportunityPromise &&
          !player.behavior.activePromises.some((pr) => pr.status === 'ativa')
        ) {
          const promiseKind: BehavioralPromiseKind =
            player.squadLevel === 'youth' ? 'espaco_base' : 'mais_minutos';
          const deadlineRound = Math.min(migrated.totalRounds, migrated.currentRound + 3);
          createdPromise = {
            id: `pr_${player.id}_${migrated.season}_${migrated.currentRound}`,
            kind: promiseKind,
            description:
              promiseKind === 'espaco_base'
                ? 'Promover ao profissional nas próximas rodadas'
                : 'Atuar em pelo menos 2 das próximas 3 rodadas',
            madeSeason: migrated.season,
            madeRound: migrated.currentRound,
            deadlineSeason: migrated.season,
            deadlineRound,
            status: 'ativa',
            targetMatches: promiseKind === 'mais_minutos' ? 2 : undefined,
            progressMatches: 0,
          };
        }
        break;
      }

      case 'explicar_decisao':
        if (traits.vanity >= 76 && traits.temperament <= 46) {
          trustDelta = -2;
          respectDelta = 1;
          moraleDelta = -2;
          toneTag = 'Contrariado';
          characterReply = `Entendi o seu ponto, mas continuo achando que eu deveria estar em campo. Não concordo com essa leitura.`;
          memorySummary = 'Discordou das justificativas técnicas sobre sua utilização.';
          memorySentiment = 'negativo';
        } else {
          respectDelta = 6;
          fairnessDelta = 6;
          trustDelta = 3;
          moraleDelta = 2;
          toneTag = 'Esclarecido';
          characterReply = `Agradeço a transparência. Mesmo querendo jogar mais, saber exatamente o critério ajuda a trabalhar em cima do que falta.`;
          memorySummary = 'Valorizou a transparência nas explicações sobre decisões técnicas.';
          memorySentiment = 'positivo';
        }
        rel.subbedEarlyFriction = 0;
        break;

      case 'mediar': {
        const conflictRel = dr.relations.find(
          (r) => r.type === 'conflito' && (r.playerAId === player.id || r.playerBId === player.id),
        );
        if (conflictRel) {
          const otherId = conflictRel.playerAId === player.id ? conflictRel.playerBId : conflictRel.playerAId;
          const otherPlayer = nextPlayers[otherId];
          conflictRel.type = 'respeito';
          conflictRel.strength = 22;
          conflictRel.lastUpdatedRound = migrated.currentRound;
          conflictRel.note = `Mediação da diretoria encerrou o atrito entre ${player.name} e ${otherPlayer?.name || 'colega'}.`;
          if (otherPlayer) {
            nextPlayers[otherId] = recordPlayerMemory(
              { ...otherPlayer, morale: clamp(otherPlayer.morale + 3, 18, 99) },
              {
                id: `mem_rec_${migrated.season}_${migrated.currentRound}_${otherId}`,
                season: migrated.season,
                round: migrated.currentRound,
                kind: 'reconciliacao',
                summary: `Reconciliou-se com ${player.name} após mediação do comando.`,
                sentiment: 'positivo',
                impactWeight: 6,
                relatedEntityId: player.id,
                relatedEntityName: player.name,
              },
            );
          }
          trustDelta = 6;
          respectDelta = 7;
          moraleDelta = 4;
          toneTag = 'Conciliador';
          characterReply = `Certo. Pelo bem do ${userClub.shortName}, vou conversar com ${otherPlayer?.name || 'ele'} e zerar essa história hoje mesmo.`;
          memoryKind = 'reconciliacao';
          memorySummary = `Reconciliou-se com ${otherPlayer?.name || 'colega'} após mediação no vestiário.`;
          memorySentiment = 'positivo';
        } else {
          trustDelta = 3;
          moraleDelta = 2;
          toneTag = 'Conciliador';
          characterReply = `Pode contar comigo para manter o ambiente leve no CT.`;
        }
        break;
      }

      case 'elogiar':
        if (traits.vanity >= 65 || traits.loyalty >= 65) {
          trustDelta = 7;
          projectDelta = 6;
          moraleDelta = 5;
          toneTag = 'Valorizado';
          characterReply = `Fico muito feliz com o reconhecimento. Sinto que meu trabalho é visto aqui e quero retribuir dentro de campo.`;
          memorySummary = 'Recebeu reconhecimento individual que fortaleceu identificação com o clube.';
          memorySentiment = 'positivo';
        } else {
          trustDelta = 4;
          moraleDelta = 3;
          toneTag = 'Motivado';
          characterReply = `Obrigado pela confiança. Seguirei mantendo o foco para ajudar a equipe.`;
        }
        break;

      case 'negociar_solucao':
        trustDelta = 5;
        respectDelta = 5;
        fairnessDelta = 5;
        moraleDelta = 3;
        toneTag = 'Construtivo';
        if (session.situationKind === 'promessa_quebrada') {
          characterReply = `Fechado. Preferia que tudo tivesse ocorrido antes, mas um plano honesto agora já mostra respeito.`;
          memorySummary = 'Chegou a um novo alinhamento honesto após ruído anterior.';
        } else if (session.situationKind === 'pedido_emprestimo') {
          characterReply = `Obrigado por abrir essa avaliação. Vou seguir treinando sério enquanto a diretoria analisa opções de empréstimo na janela.`;
          memorySummary = 'Recebeu sinal verde para avaliação de empréstimo pela diretoria.';
        } else if (session.situationKind === 'pedido_transferencia') {
          characterReply = `Fico mais tranquilo sabendo que o clube vai avaliar o mercado com franqueza. Enquanto estiver aqui, mantenho meu respeito em campo.`;
          memorySummary = 'Diretoria concordou em avaliar opções de mercado preservando os interesses do clube.';
        } else if (session.situationKind === 'pedido_renovacao') {
          characterReply = `Ótima notícia. Vou aguardar o contato da diretoria para discutir termos com calma quando abrirem a negociação.`;
          memorySummary = 'Diretoria demonstrou abertura para negociar renovação contratual.';
        } else {
          characterReply = `Esse equilíbrio funciona para mim. Vamos seguir trabalhando juntos com clareza.`;
          memorySummary = 'Alinhou solução prática em conversa direta com o comando.';
        }
        memorySentiment = 'positivo';
        break;

      case 'pedir_tempo':
        trustDelta = traits.professionalism >= 68 ? 1 : -1;
        respectDelta = 2;
        moraleDelta = traits.temperament <= 46 ? -2 : 0;
        toneTag = 'Aguardando';
        characterReply =
          traits.professionalism >= 68
            ? `Entendo que o clube precisa avaliar com calma. Vou seguir treinando e aguardo um retorno concreto.`
            : `Tudo bem, mas espero que esse tempo não vire esquecimento como às vezes acontece.`;
        memorySummary = 'CEO pediu tempo para avaliar a situação antes de decidir.';
        memorySentiment = 'neutro';
        break;

      case 'recusar_justificativa':
        trustDelta = traits.loyalty >= 70 || traits.professionalism >= 72 ? -2 : -6;
        respectDelta = 1;
        fairnessDelta = 1;
        moraleDelta = traits.temperament <= 48 ? -5 : -2;
        toneTag = 'Contrariado';
        characterReply = `Não era a resposta que eu esperava, mas pelo menos você falou a verdade sem enrolar. Vou assimilar e pensar nos próximos passos.`;
        memorySummary = 'Recebeu recusa franca com justificativa do clube.';
        memorySentiment = 'negativo';
        break;

      case 'estabelecer_limites':
        respectDelta = 3;
        trustDelta = traits.loyalty >= 68 ? 0 : -4;
        moraleDelta = traits.temperament <= 45 ? -4 : -1;
        toneTag = 'Firme';
        characterReply = `Ficou claro o limite do clube. Respeito a diretriz, embora eu mantenha minha opinião sobre meu momento.`;
        memorySummary = 'CEO estabeleceu limites institucionais claros durante a conversa.';
        memorySentiment = 'neutro';
        break;

      case 'encerrar':
      default:
        toneTag = 'Encerrado';
        characterReply = `Tudo bem, vamos seguir a rotina de treinos e conversar novamente quando precisar.`;
        break;
    }

    rel.trust = clamp(rel.trust + trustDelta, 5, 100);
    rel.respect = clamp(rel.respect + respectDelta, 5, 100);
    rel.fairnessPerception = clamp(rel.fairnessPerception + fairnessDelta, 5, 100);
    rel.projectIdentification = clamp(rel.projectIdentification + projectDelta, 5, 100);
    rel.lastUpdatedSeason = migrated.season;
    rel.lastUpdatedRound = migrated.currentRound;
    const { status, statusLabel } = deriveCoachRelationStatus(rel);

    const updatedPromises = createdPromise
      ? [...player.behavior.activePromises, createdPromise].slice(-6)
      : player.behavior.activePromises;

    const adjustedMedPsych = applyMedicalDialogueIntentAdjustment(player, choice.intent);
    player = {
      ...player,
      morale: clamp(player.morale + moraleDelta, 18, 99),
      behavior: {
        ...player.behavior,
        coachRelation: { ...rel, status, statusLabel },
        activePromises: updatedPromises,
        medicalPsychology: adjustedMedPsych ?? player.behavior.medicalPsychology,
      },
    };

    if (memorySummary) {
      player = recordPlayerMemory(player, {
        id: `mem_dlg_${migrated.season}_${migrated.currentRound}_${player.id}_${session.turn}_${choice.intent}`,
        season: migrated.season,
        round: migrated.currentRound,
        kind: memoryKind,
        summary: memorySummary,
        sentiment: memorySentiment,
        impactWeight: createdPromise || memoryKind === 'reconciliacao' ? 7 : 5,
      });
    }

    // Recompute standing/situation tag
    const isStarter = userClub.tactics.starterIds.includes(player.id);
    player = {
      ...player,
      behavior: {
        ...player.behavior!,
        currentSituationTag: derivePlayerSituationTag(
          player,
          player.behavior!.coachRelation,
          player.behavior!.personalLife,
          isStarter,
          dr.relations,
        ),
        squadStandingLabel: deriveSquadStandingLabel(player, isStarter, dr),
      },
    };

    nextPlayers[player.id] = player;
    nextPlayerTrust[player.id] = clamp(
      Math.round((nextPlayerTrust[player.id] ?? rel.trust) * 0.4 + rel.trust * 0.6),
      10,
      100,
    );

    // Sync with negotiations.playerRelations if present
    if (nextNegotiations) {
      const existingPr = nextNegotiations.playerRelations?.[player.id];
      const delta = Math.round((trustDelta + respectDelta) * 0.5);
      nextNegotiations = {
        ...nextNegotiations,
        playerRelations: {
          ...(nextNegotiations.playerRelations || {}),
          [player.id]: {
            entityId: player.id,
            entityType: 'player',
            score: clamp((existingPr?.score ?? 58) + delta, 10, 100),
            completedDeals: existingPr?.completedDeals ?? 0,
            failedNegotiations: existingPr?.failedNegotiations ?? 0,
            rejectedOffers: existingPr?.rejectedOffers ?? 0,
            promisesKept: existingPr?.promisesKept ?? 0,
            promisesBroken: existingPr?.promisesBroken ?? 0,
            rivalryLevel: existingPr?.rivalryLevel ?? 0,
            lastInteractionSeason: migrated.season,
            lastInteractionRound: migrated.currentRound,
            recentNote: memorySummary || `Conversa no gabinete (${toneTag})`,
          },
        },
      };
    }

    // Publish news on major loyalty/reconciliation statements
    if (isClosing && memoryKind === 'reconciliacao') {
      generatedNews = createBehavioralNewsArticle({
        id: `news_beh_reconcile_${migrated.season}_${migrated.currentRound}_${player.id}`,
        season: migrated.season,
        round: migrated.currentRound,
        category: 'diretoria',
        headline: `Paz selada no CT: mediação encerra atrito envolvendo ${player.name} no ${userClub.shortName}`,
        summary: `A diretoria conduziu conversa direta no vestiário e o ambiente voltou à normalidade para a sequência da temporada.`,
        relatedClubId: userClub.id,
        relatedPlayerId: player.id,
      });
    } else if (isClosing && rel.status === 'aliado' && traits.loyalty >= 74 && trustDelta >= 5) {
      generatedNews = createBehavioralNewsArticle({
        id: `news_beh_stay_${migrated.season}_${migrated.currentRound}_${player.id}`,
        season: migrated.season,
        round: migrated.currentRound,
        category: 'diretoria',
        headline: `Identificação: ${player.name} reforça desejo de seguir fazendo história no ${userClub.shortName}`,
        summary: `Após diálogo positivo com a cúpula do clube, ${player.name} sinalizou total comprometimento com o projeto esportivo.`,
        relatedClubId: userClub.id,
        relatedPlayerId: player.id,
      });
    }

    // Route approved/acknowledged initiatives into real official flows (never auto-executes deals or lineups)
    let createdReferralNote = '';
    const shouldCreateReferral =
      (session.situationKind === 'pedido_emprestimo' && choice.intent === 'negociar_solucao') ||
      (session.situationKind === 'pedido_transferencia' && choice.intent === 'negociar_solucao') ||
      (session.situationKind === 'pedido_renovacao' && choice.intent === 'negociar_solucao') ||
      (session.situationKind === 'sugestao_funcao_tatica' && choice.intent === 'compreensao') ||
      (session.situationKind === 'apoio_relacao_comissao' &&
        (choice.intent === 'compreensao' || choice.intent === 'negociar_solucao'));
    if (shouldCreateReferral) {
      const referral = createInitiativeReferral({
        state: { ...migrated, players: nextPlayers, negotiations: nextNegotiations },
        player:
          session.situationKind === 'apoio_relacao_comissao' && playerBeforeDialogue
            ? playerBeforeDialogue
            : player,
        originInitiative: session.situationKind,
        sourceSituationId: session.situationId,
        sourceDialogueId: session.id,
        season: migrated.season,
        round: migrated.currentRound,
      });
      if (referral) {
        nextInitiativeReferrals = upsertInitiativeReferral(nextInitiativeReferrals, referral);
        createdReferralNote =
          referral.kind === 'loan_evaluation'
            ? 'Encaminhado ao avaliador oficial de empréstimos'
            : referral.kind === 'transfer_evaluation'
              ? 'Encaminhado para avaliação oficial de mercado'
              : referral.kind === 'renewal_negotiation'
                ? 'Encaminhado ao fluxo oficial de renovação'
                : referral.kind === 'coach_tactical_suggestion'
                  ? 'Sugestão enviada ao treinador (tática intacta)'
                  : 'Acompanhamento enviado à comissão técnica';
      }
    }

    const parts: string[] = [];
    if (moraleDelta !== 0) parts.push(`Moral ${moraleDelta > 0 ? '+' : ''}${moraleDelta}`);
    if (trustDelta !== 0) parts.push(`Confiança ${trustDelta > 0 ? '+' : ''}${trustDelta}`);
    if (createdPromise) parts.push(`Promessa registrada até S${createdPromise.deadlineRound}`);
    if (memoryKind === 'reconciliacao') parts.push('Conflito resolvido no vestiário');
    if (createdReferralNote) parts.push(createdReferralNote);
    impactSummary = parts.length > 0 ? parts.join(' · ') : 'Diálogo registrado';
  } else {
    // Agent turn resolution (personality-, credibility-, finance- and history-aware)
    const agent = nextNegotiations?.agents?.[entityId];
    if (!agent || !nextNegotiations) {
      return { state: migrated, session: null, impactSummary: '' };
    }
    const profile = deriveAgentProfile(agent);
    const prevRel = nextNegotiations.agentRelations?.[agent.id];
    const hasBrokenHistory = (prevRel?.promisesBroken ?? 0) > 0;
    const clubCashTight = userClub.balance < 1_000_000;
    const relatedPlayer = session.relatedPlayerId ? nextPlayers[session.relatedPlayerId] : undefined;
    const linkedOutreach = session.situationId
      ? system.agentOutreaches.find((o) => o.id === session.situationId)
      : undefined;

    let rawDelta: number;
    switch (choice.intent) {
      case 'aceitar_convite':
        rawDelta = 9;
        toneTag = 'Parceria';
        characterReply = `Excelente! O encontro fortaleceu a ponte entre a ${agent.agencyName} e o ${userClub.shortName}. Conte conosco nas próximas janelas.`;
        break;
      case 'recusar_convite':
        rawDelta = agent.patience >= 4 ? -1 : -4;
        toneTag = 'Formal';
        characterReply = `Compreendo a agenda apertada. Fica para uma próxima oportunidade — seguimos em contato profissional.`;
        break;
      case 'solicitar_informacoes':
        rawDelta = profile.credibility >= 68 ? 3 : -1;
        nextInfoRevealed = true;
        toneTag = profile.credibility >= 68 ? 'Transparente' : 'Vago';
        if (profile.credibility < 52) {
          characterReply = `Posso dizer que há consultas informais nos bastidores${linkedOutreach?.interestedClubName ? `, citam até o ${linkedOutreach.interestedClubName}` : ''}, mas ainda nada no papel. A diretoria precisa se antecipar se quiser segurar.`;
        } else if (relatedPlayer) {
          const wageNote = clubCashTight
            ? 'sei que o orçamento do clube pede cuidado'
            : 'há margem para estruturar uma conversa justa';
          characterReply = `Sendo franco: a prioridade de ${relatedPlayer.name} é estabilidade e clareza de projeto (${profile.preferredMarkets.join(' / ')}). Como ${wageNote}, aceito avançar com transparência.`;
        } else {
          characterReply = `Trabalhamos principalmente com ${profile.preferredMarkets.join(' e ')}. Quando abrimos conversa, buscamos clareza sobre projeto esportivo e compromisso real.`;
        }
        break;
      case 'pedir_tempo':
        rawDelta = agent.patience >= 4 ? 1 : -3;
        toneTag = agent.patience >= 4 ? 'Paciente' : 'Impaciente';
        characterReply =
          agent.patience >= 4
            ? `Sem problema, Presidente. Entendo que decisões sérias passam por avaliação interna. Aguardo retorno em breve.`
            : `Posso aguardar alguns dias, mas no mercado quem demora demais perde prioridade. Não conte com espera longa.`;
        break;
      case 'contraproposta':
        rawDelta =
          profile.archetype === 'comercial_agressivo'
            ? clubCashTight
              ? -2
              : 2
            : 5;
        toneTag =
          profile.archetype === 'comercial_agressivo' ? 'Calculista' : 'Receptivo';
        characterReply =
          profile.archetype === 'comercial_agressivo'
            ? `Ouvi a contraproposta${clubCashTight ? ', ainda que enxuta diante do caixa apertado' : ''}. É um ponto de partida, mas os números finais precisam passar pela mesa oficial.`
            : `Meio-termo honesto ajuda bastante. Vou alinhar com o atleta e podemos formalizar pelos canais oficiais.`;
        break;
      case 'estabelecer_limites':
        rawDelta = profile.archetype === 'comercial_agressivo' ? -6 : -1;
        toneTag = 'Tenso';
        characterReply =
          profile.archetype === 'comercial_agressivo'
            ? `Respeito sua política, mas não espere que eu deixe dinheiro na mesa pelos meus clientes. O mercado continua girando.`
            : `Anotado. Clareza sobre limites evita desgaste futuro — pelo menos sabemos exatamente até onde o clube vai.`;
        break;
      case 'recusar_justificativa':
        rawDelta = agent.loyaltyBias >= 68 ? -2 : -5;
        toneTag = 'Encerrado';
        characterReply = `Agradeço a franqueza em vez de prometer o que não vai cumprir. Seguimos caminhos diferentes neste tema e mantenho o canal profissional.`;
        break;
      case 'encaminhar_negociacao':
        rawDelta = hasBrokenHistory ? 3 : 6;
        toneTag = 'Mesa Oficial';
        characterReply = hasBrokenHistory
          ? `Certo. Depois de promessas que ficaram pelo caminho antes, prefiro tratar tudo formalmente na mesa oficial de negociações.`
          : `Ótimo passo. Vamos levar os termos para o fluxo oficial do clube e concluir tudo dentro das regras.`;
        break;
      case 'negociar_solucao':
        rawDelta = 5;
        toneTag = 'Construtivo';
        characterReply = `Bom ouvir abertura da diretoria. Vamos manter o canal direto para construir boas operações para os dois lados.`;
        break;
      case 'explicar_decisao':
        rawDelta = agent.careerFocus >= 70 ? 4 : 1;
        toneTag = 'Transparente';
        characterReply = `Agradeço pela clareza sobre o projeto esportivo. Vou repassar essa leitura ao atleta e acompanhar os próximos jogos.`;
        break;
      case 'profissionalismo':
        rawDelta = agent.loyaltyBias >= 68 ? -2 : -7;
        toneTag = 'Tenso';
        characterReply = `Respeito a autonomia do clube, mas também defendo a carreira dos meus clientes. Se o cenário não evoluir, o mercado tem outras portas.`;
        break;
      default:
        rawDelta = 0;
        toneTag = 'Encerrado';
        characterReply = `Perfeito, seguimos conversando ao longo da temporada.`;
        break;
    }

    const relDelta =
      rawDelta > 0
        ? Math.round(rawDelta * profile.trustGainSensitivity)
        : rawDelta < 0
          ? Math.round(rawDelta * profile.frictionSensitivity)
          : 0;

    const nextScore = clamp((prevRel?.score ?? 55) + relDelta, 10, 100);
    nextNegotiations = {
      ...nextNegotiations,
      agentRelations: {
        ...(nextNegotiations.agentRelations || {}),
        [agent.id]: {
          entityId: agent.id,
          entityType: 'agent',
          score: nextScore,
          completedDeals: prevRel?.completedDeals ?? 0,
          failedNegotiations: prevRel?.failedNegotiations ?? 0,
          rejectedOffers: prevRel?.rejectedOffers ?? 0,
          promisesKept: prevRel?.promisesKept ?? 0,
          promisesBroken: prevRel?.promisesBroken ?? 0,
          rivalryLevel: prevRel?.rivalryLevel ?? 0,
          lastInteractionSeason: migrated.season,
          lastInteractionRound: migrated.currentRound,
          recentNote: `Conversa sobre ${session.title} (${toneTag})`,
        },
      },
    };
    impactSummary =
      relDelta !== 0
        ? `Relação com ${agent.name} (${profile.archetypeLabel}) ajustada — ${toneTag}`
        : `Contato registrado com ${agent.agencyName}`;
  }

  const charMsg: DialogueTurnMessage = {
    id: `msg_char_${Date.now()}_${session.turn}`,
    turn: session.turn,
    sender: 'character',
    senderName: session.entityName,
    text: characterReply,
    toneTag,
  };

  const nextMessages = [...session.messages, managerMsg, charMsg].slice(-12);
  const linkedOutreachForChoices =
    session.targetType === 'agent' && session.situationId
      ? system.agentOutreaches.find((o) => o.id === session.situationId)
      : undefined;
  const nextChoices: DialogueChoiceOption[] = isClosing
    ? []
    : session.targetType === 'player'
      ? getPlayerSituationChoices(
          session.situationKind,
          nextTurn,
          nextPlayers[entityId],
          Boolean(nextPlayers[entityId]?.behavior?.memories.some((m) => m.kind === 'promessa_quebrada')),
        )
      : getAgentChoices(
          session.situationKind,
          nextTurn,
          linkedOutreachForChoices?.kind,
          Boolean(session.relatedPlayerId),
          nextInfoRevealed,
        );

  const updatedSession: ChainedDialogueSession = {
    ...session,
    turn: isClosing ? session.turn : nextTurn,
    status: isClosing ? 'concluida' : 'ativa',
    messages: nextMessages,
    availableChoices: nextChoices,
    outcomeSummary: isClosing ? impactSummary : session.outcomeSummary,
    chosenIntents: [...session.chosenIntents, choice.intent],
    infoRevealed: nextInfoRevealed,
  };

  // Mark linked situation / outreach resolved when closing
  const nextPendingSituations = isClosing
    ? system.pendingSituations.map((s) =>
        s.id === session.situationId || (s.entityId === entityId && s.kind === session.situationKind)
          ? { ...s, resolved: true }
          : s,
      )
    : system.pendingSituations;

  const nextAgentOutreaches = isClosing
    ? system.agentOutreaches.map((o) =>
        o.id === session.situationId || (session.targetType === 'agent' && o.agentId === entityId && o.status === 'pendente')
          ? { ...o, status: 'respondida' as const }
          : o,
      )
    : system.agentOutreaches;

  // Recompute dressing room atmosphere if player dialogue changed morale/conflict
  const seniorSquad = Object.values(nextPlayers).filter(
    (p) => p.clubId === userClub.id && isSeniorSquadPlayer(p),
  );
  const drMetrics = computeDressingRoomAtmosphere(seniorSquad, dr.relations, dr.leaderIds);
  dr.atmosphere = drMetrics.atmosphere;
  dr.cohesionLabel = drMetrics.cohesionLabel;
  dr.recentSummary = drMetrics.recentSummary;

  const nextRecentSummaries = isClosing
    ? [
        {
          id: updatedSession.id,
          entityId,
          entityName: session.entityName,
          season: migrated.season,
          round: migrated.currentRound,
          outcomeSummary: impactSummary,
        },
        ...system.recentDialogueSummaries,
      ].slice(0, 20)
    : system.recentDialogueSummaries;

  const nextCooldowns =
    isClosing && session.targetType === 'player'
      ? recordInitiativeCooldown(
          system.initiativeCooldowns,
          makeInitiativeCooldownKey(entityId, session.situationKind),
          migrated.season,
          migrated.currentRound,
        )
      : system.initiativeCooldowns;

  const nextAgentCooldowns =
    isClosing && session.targetType === 'agent' && linkedOutreachForChoices
      ? recordAgentOutreachCooldown(
          system.agentOutreachCooldowns,
          linkedOutreachForChoices.cooldownKey ||
            makeAgentOutreachCooldownKey(
              entityId,
              linkedOutreachForChoices.kind,
              linkedOutreachForChoices.playerId,
            ),
          migrated.season,
          migrated.currentRound,
        )
      : system.agentOutreachCooldowns;

  return {
    state: {
      ...migrated,
      players: nextPlayers,
      playerTrust: nextPlayerTrust,
      negotiations: nextNegotiations,
      newsFeed: generatedNews ? prependNewsArticles(migrated.newsFeed, [generatedNews]) : migrated.newsFeed,
      behaviorSystem: {
        ...system,
        dressingRooms: {
          ...system.dressingRooms,
          [userClub.id]: dr,
        },
        pendingSituations: nextPendingSituations,
        agentOutreaches: nextAgentOutreaches,
        activeDialogues: {
          ...system.activeDialogues,
          [entityId]: updatedSession,
        },
        recentDialogueSummaries: nextRecentSummaries,
        initiativeCooldowns: nextCooldowns,
        initiativeReferrals: nextInitiativeReferrals,
        agentOutreachCooldowns: nextAgentCooldowns,
      },
    },
    session: updatedSession,
    impactSummary,
  };
}
