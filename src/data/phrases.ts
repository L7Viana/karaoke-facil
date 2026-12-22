export interface ScoreTier {
  min: number;
  label: string;
  phrases: string[];
}

export const SCORE_TIERS: ScoreTier[] = [
  {
    min: 95,
    label: 'Lenda Absoluta',
    phrases: [
      'Avisa o The Voice que já encontramos o vencedor da temporada!',
      'Até o microfone pediu um autógrafo no final!',
      'O vizinho acabou de abrir a janela só pra aplaudir de pé!',
      'Que absurdo! Você humilhou o playback original!',
      'Chamem um caça-talentos — isso aqui não é mais karaokê, é turnê mundial!',
    ],
  },
  {
    min: 85,
    label: 'Show de Palco',
    phrases: [
      'Se fosse ao vivo na TV, as quatro cadeiras viravam sem pensar!',
      'O banheiro de casa perdeu um talento internacional!',
      'Afinação digna de gravação em estúdio — só faltou a fumaça no palco!',
      'Você literalmente carregou essa música nas costas. Espetacular!',
      'A plateia já tá pedindo bis e ingresso pro próximo show!',
    ],
  },
  {
    min: 70,
    label: 'Mandou Muito Bem',
    phrases: [
      'Belo show! Só deu uma escorregada artística no refrão pra dar emoção.',
      'Foi incrível! O tom original até deu uma passadinha pra cumprimentar.',
      'Energia lá em cima e voz firme — já pode abrir o show da galera!',
      'Ficou bom demais! Agora só falta ensaiar a pose de estrela pop.',
      'Passou no teste com folga — o microfone agradece a parceria!',
    ],
  },
  {
    min: 55,
    label: 'Coragem & Alma',
    phrases: [
      'Afinação opcional, entusiasmo obrigatório! E isso você sobrou!',
      'A emoção superou a técnica — e no karaokê é exatamente isso que conta!',
      'Não foi perfeito, mas ninguém conseguiu ficar parado!',
      'Você cantou com o coração (os ouvidos a gente negocia depois).',
      'Nota oficial de quem se diverte mais do que a banda original!',
    ],
  },
  {
    min: 40,
    label: 'Aventura Musical',
    phrases: [
      'Você inventou uma melodia totalmente inédita — parabéns pela ousadia!',
      'O tom original mandou um abraço bem lá de longe.',
      'Parece que você e a música estavam brigando… e você quase venceu!',
      'Estilo livre experimental! Críticos ainda estão tentando entender.',
      'Pelo menos o ritmo da vida você não perdeu. Vai mais uma!',
    ],
  },
  {
    min: 0,
    label: 'Clássico de Karaokê',
    phrases: [
      'O chuveiro te ama exatamente do jeito que você é!',
      'O gato do vizinho acabou de fazer as malas e mudar de bairro.',
      'A música acabou e ninguém se feriu — considero isso uma vitória!',
      'Respira fundo, bebe uma água e finge que era aquecimento!',
      'Os tímpanos do microfone pediram férias remuneradas.',
    ],
  },
];

export function pickFunnyPhrase(score: number): { label: string; phrase: string } {
  const tier = SCORE_TIERS.find((t) => score >= t.min) ?? SCORE_TIERS[SCORE_TIERS.length - 1];
  const idx = Math.floor(Math.random() * tier.phrases.length);
  return {
    label: tier.label,
    phrase: tier.phrases[idx],
  };
}
