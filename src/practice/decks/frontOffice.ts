// Front office deck: the salary cap, contracts, player rights, the draft and rosters.
// Figures are for 2026 under the 2020 CBA (runs through the 2030 season). Checked 18 Dec 2026.

import type { StudyCard } from '../srs';

type Raw = Omit<StudyCard, 'deck'>;
const card = (c: Raw): StudyCard => ({ ...c, deck: 'fo' });

export const FO_TOPICS = ['Cap basics', 'Contracts', 'Dead money', 'Player rights', 'Tags', 'Draft', 'Rosters', 'Strategy'];

export const FO_CARDS: StudyCard[] = [
  // Cap basics
  card({ id: 'cap-2026', topic: 'Cap basics', q: 'What was the 2026 NFL salary cap per team?', a: '$301.2 million',
    wrong: ['$279.2 million', '$255.4 million', '$325.0 million'], accept: ['301.2 million', '$301.2M', '301.2'],
    more: 'The first cap over $300M, up $22M from 2025 ($279.2M). Projections for 2027 are about $322–330M.' }),
  card({ id: 'cap-hard', topic: 'Cap basics', q: 'Is the NFL cap a hard cap or a soft cap?', a: 'A hard cap: no team may go over it',
    wrong: ['A soft cap: teams may go over it to re-sign their own players', 'A luxury tax: teams pay a tax on spending above it', 'Only a spending floor, with no ceiling'],
    accept: ['hard cap', 'hard'], more: 'Unlike the NBA, there are no exceptions that let a team go over.' }),
  card({ id: 'cap-carry', topic: 'Cap basics', q: 'What happens to cap space a team doesn\'t use?', a: 'It can be carried over into next year',
    wrong: ['It expires at the end of the league year', 'It goes to the players\' union', 'It is split among the other 31 teams'],
    accept: ['carried over', 'carryover', 'rolls over'], more: 'Carryover rewards teams that stay under the cap.' }),
  card({ id: 'cap-march', topic: 'Cap basics', q: 'When must every team be under the cap?', a: 'When the new league year starts in March',
    wrong: ['On the first day of the regular season', 'The day after the draft', 'On June 1'],
    accept: ['start of the league year', 'new league year', 'march'], more: 'In 2026 the league year began on 11 March.' }),
  card({ id: 'cap-top51', topic: 'Cap basics', q: 'What is the Top-51 rule?', a: 'In the offseason, only a team\'s 51 biggest cap hits count',
    wrong: ['Teams may keep 51 players on the game-day roster', 'Only the top 51 draft picks get guaranteed deals', 'Only the 51 highest-paid players can be tagged'],
    more: 'Offseason rosters run up to 90 players. From the regular season on, every contract counts.' }),
  card({ id: 'cap-vs-cash', topic: 'Cap basics', q: 'Why can a player\'s cap hit differ from the cash he is paid that year?', a: 'Bonuses are paid up front but counted on the cap over several years',
    wrong: ['Taxes are taken out before the cap counts it', 'The cap only counts base salary', 'Cash is paid by the league, not the team'],
    more: 'Most cap moves (restructures, void years) work in the gap between cash and cap.' }),
  card({ id: 'cba-end', topic: 'Cap basics', q: 'Through which season does the current CBA run?', a: 'The 2030 season',
    wrong: ['The 2027 season', 'The 2028 season', 'The 2035 season'], accept: ['2030'], more: 'The CBA was signed in 2020.' }),

  // Contracts
  card({ id: 'k-max5', topic: 'Contracts', q: 'Over how many years at most can a signing bonus be prorated?', a: 'Five',
    wrong: ['Three', 'Seven', 'The full contract, however long'], accept: ['5', 'five years', '5 years'],
    more: 'A 7-year deal still spreads its bonus over only 5 years.' }),
  card({ id: 'k-20-5', topic: 'Contracts', q: 'A 5-year deal has a $20M signing bonus. How much of the bonus counts on the cap each year?', a: '$4M',
    wrong: ['$20M in year 1', '$5M', '$10M'], accept: ['4', '4m', '4 million', '$4 million'], more: '$20M ÷ 5 = $4M a year.' }),
  card({ id: 'k-12-3', topic: 'Contracts', q: 'A 3-year deal has a $12M signing bonus. Yearly bonus charge?', a: '$4M',
    wrong: ['$2.4M', '$12M in year 1', '$6M'], accept: ['4', '4m', '4 million'], more: '$12M ÷ 3 years = $4M.' }),
  card({ id: 'k-30-6', topic: 'Contracts', q: 'A 6-year deal has a $30M signing bonus. How is it counted?', a: '$6M a year for 5 years',
    wrong: ['$5M a year for 6 years', '$30M in year 1', '$7.5M a year for 4 years'], more: 'Five-year maximum: $30M ÷ 5 = $6M.' }),
  card({ id: 'k-p5', topic: 'Contracts', q: 'What does the CBA call a player\'s base salary?', a: 'Paragraph 5 salary',
    wrong: ['Article 13 salary', 'Schedule A salary', 'Section 1 pay'], accept: ['paragraph 5'], more: 'After paragraph 5 of the standard player contract.' }),
  card({ id: 'k-roster', topic: 'Contracts', q: 'When does a roster bonus count on the cap?', a: 'In the year it\'s earned',
    wrong: ['Spread over the contract like a signing bonus', 'Only if he makes the Pro Bowl', 'On next year\'s cap'],
    more: 'A roster bonus is paid for being on the roster on a set date.' }),
  card({ id: 'k-option', topic: 'Contracts', q: 'How is an option bonus counted?', a: 'Prorated like a signing bonus, up to 5 years',
    wrong: ['All in the year it\'s paid', 'Never: it\'s outside the cap', 'Split over two years'] }),
  card({ id: 'k-ltbe', topic: 'Contracts', q: 'What are LTBE incentives?', a: 'Likely to be earned incentives, which count on this year\'s cap',
    wrong: ['Incentives that never count on the cap', 'Bonuses for long-term injury', 'Money paid only after retirement'],
    more: 'Usually ones he reached last season. Not-likely (NLTBE) incentives count only once earned; the difference is settled on next year\'s cap.' }),
  card({ id: 'k-restructure', topic: 'Contracts', q: 'What does a restructure usually do?', a: 'Turns base salary into a signing bonus to lower this year\'s cap hit',
    wrong: ['Cuts the player\'s total pay', 'Removes years from the end of the contract', 'Removes his guarantees'],
    more: 'Same cash, often sooner. This year\'s hit drops and later years\' hits rise.' }),
  card({ id: 'k-void', topic: 'Contracts', q: 'What are void years?', a: 'Fake years at the end of a deal so bonus money can be spread over more seasons',
    wrong: ['Years the player can opt out of', 'Years when the cap is suspended', 'Years a suspended player isn\'t paid'],
    more: 'When they void, the proration left over becomes dead money.' }),
  card({ id: 'k-guar', topic: 'Contracts', q: 'Why read "guaranteed at signing" instead of a contract\'s headline total?', a: 'The total often includes years the team can cut him before paying',
    wrong: ['The headline total is always fully guaranteed', 'Guarantees don\'t count on the cap', 'The headline total excludes bonuses'] }),

  // Dead money
  card({ id: 'd-def', topic: 'Dead money', q: 'What is dead money?', a: 'Cap charges for a player who is no longer on the team',
    wrong: ['Unused cap space that expires', 'Fines paid by players', 'Incentives a player failed to earn'],
    more: 'Mostly bonus proration not yet counted, plus any guaranteed salary still owed.' }),
  card({ id: 'd-pre', topic: 'Dead money', q: 'A player is cut before June 2. What happens to his remaining bonus proration?', a: 'It all accelerates onto this year\'s cap',
    wrong: ['It disappears', 'It moves to next year', 'It is split evenly over the years left'] }),
  card({ id: 'd-two', topic: 'Dead money', q: 'How many post-June 1 designations does a team get each league year?', a: 'Two',
    wrong: ['One', 'Three', 'Unlimited'], accept: ['2'] }),
  card({ id: 'd-split', topic: 'Dead money', q: 'A $5M bonus over 5 years; he\'s cut after year 2 with a post-June 1 designation. How is the dead money split?', a: '$1M this year, $2M next year',
    wrong: ['$3M this year, nothing next year', '$1.5M this year, $1.5M next year', 'Nothing this year, $3M next year'],
    more: '$3M is left. This year\'s $1M share stays; the other $2M moves to next year.' }),
  card({ id: 'd-save', topic: 'Dead money', q: 'How much cap space does cutting a player save?', a: 'His cap hit minus the dead money',
    wrong: ['His full cap hit', 'His base salary', 'Nothing until next year'], accept: ['cap hit minus dead money'] }),
  card({ id: 'd-when', topic: 'Dead money', q: 'A team cuts a player in March with a post-June 1 designation. When does it get the cap savings?', a: 'After June 1',
    wrong: ['Right away in March', 'At the start of next league year', 'After the trade deadline'] }),

  // Player rights
  card({ id: 'r-ufa', topic: 'Player rights', q: 'Who becomes an unrestricted free agent when his contract ends?', a: 'A player with 4 or more accrued seasons',
    wrong: ['A player with exactly 3 accrued seasons', 'A player with 2 accrued seasons', 'Any player'] }),
  card({ id: 'r-rfa', topic: 'Player rights', q: 'Who is a restricted free agent?', a: 'A player with exactly 3 accrued seasons',
    wrong: ['A player with 4 or more accrued seasons', 'A player with fewer than 3', 'Any player who was tagged'],
    more: 'His team can tender him (1st-round, 2nd-round, original-round or right of first refusal) and match any offer sheet.' }),
  card({ id: 'r-erfa', topic: 'Player rights', q: 'Who is an exclusive-rights free agent?', a: 'A player with fewer than 3 accrued seasons',
    wrong: ['A player with exactly 3', 'A player with 4 or more', 'A tagged player'], more: 'A minimum tender keeps him; he can\'t negotiate with other teams.' }),
  card({ id: 'r-accrued', topic: 'Player rights', q: 'What counts as an accrued season?', a: '6 or more regular-season games on full pay status',
    wrong: ['Any season on the roster in Week 1', '10 games played', 'A full 17-game season'] }),

  // Tags
  card({ id: 't-comp', topic: 'Tags', q: 'A team declines to match an offer sheet for its non-exclusive franchise player. What does it get?', a: 'Two first-round picks',
    wrong: ['One first-round pick', 'A compensatory third-round pick', 'Nothing'] }),
  card({ id: 't-trans', topic: 'Tags', q: 'What does the transition tag give the team?', a: 'The right to match an offer, but no picks if it doesn\'t',
    wrong: ['Two first-round picks', 'Exclusive negotiating rights', 'A five-year contract'], more: 'It pays a top-10 average at the position.' }),
  card({ id: 't-one', topic: 'Tags', q: 'How many players can a team tag each year?', a: 'One', wrong: ['Two', 'Three', 'As many as it can afford'], accept: ['1'] }),
  card({ id: 't-qb', topic: 'Tags', q: 'About how much was the 2026 non-exclusive franchise tag for a QB?', a: '$43.9M',
    wrong: ['$27.3M', '$14.3M', '$60.0M'], accept: ['43.9', '43.9m', '$43.9 million'], more: 'WR $27.3M · LB $26.9M · TE $15.0M · RB $14.3M.' }),
  card({ id: 't-again', topic: 'Tags', q: 'A player is tagged a second year in a row. What must the team pay him?', a: '120% of his previous tag salary (if higher)',
    wrong: ['The same as last year', '150% of the cap average', 'Double his previous salary'], more: 'A third tag means 144%.' }),
  card({ id: 't-window', topic: 'Tags', q: 'When was the 2026 franchise tag window?', a: '17 February to 3 March',
    wrong: ['1 to 15 January', 'The week after the draft', '1 to 15 June'] }),

  // Draft
  card({ id: 'dr-rounds', topic: 'Draft', q: 'How many rounds does the NFL draft have?', a: 'Seven', wrong: ['Five', 'Six', 'Ten'], accept: ['7'] }),
  card({ id: 'dr-5th', topic: 'Draft', q: 'Who can get a fifth-year option?', a: 'First-round picks; the team decides after year 3',
    wrong: ['Any drafted player, after year 4', 'Undrafted free agents only', 'Veterans with 5 accrued seasons'],
    more: 'The decision is due in early May. Once exercised, the option is fully guaranteed.' }),
  card({ id: 'dr-comp', topic: 'Draft', q: 'Who gets compensatory picks?', a: 'Teams that lose more and better free agents than they sign (rounds 3–7)',
    wrong: ['The worst teams, in round 1', 'Teams that lost a trade', 'Teams under the cap floor'],
    more: 'There are also extra 3rd-rounders when a team\'s minority coach or executive is hired away as head coach or GM.' }),
  card({ id: 'dr-length', topic: 'Draft', q: 'How long is a drafted rookie\'s contract?', a: 'Four years', wrong: ['Two years', 'Three years', 'Five years'], accept: ['4', '4 years'] }),
  card({ id: 'dr-scale', topic: 'Draft', q: 'What sets most of a draft pick\'s pay?', a: 'The rookie wage scale, by draft slot',
    wrong: ['Open negotiation like a free agent', 'His college stats', 'The team\'s cap space'] }),
  card({ id: 'dr-chart', topic: 'Draft', q: 'What is a draft trade value chart for?', a: 'Point values per pick, used as a starting point for pick trades',
    wrong: ['Ranking players by talent', 'Setting rookie salaries', 'Deciding compensatory picks'],
    more: 'The old Jimmy Johnson chart overvalues top picks; newer charts based on results value them less.' }),

  // Rosters
  card({ id: 'ro-53', topic: 'Rosters', q: 'How many players are on an in-season active roster?', a: '53', wrong: ['46', '48', '60'] }),
  card({ id: 'ro-ps', topic: 'Rosters', q: 'How many players can be on a practice squad?', a: '16', wrong: ['10', '12', '20'],
    more: 'Most of the spots must go to first- or second-year players.' }),
  card({ id: 'ro-min', topic: 'Rosters', q: 'What was the 2026 minimum salary for a rookie?', a: '$885,000',
    wrong: ['$750,000', '$1,005,000', '$1,300,000'], accept: ['885000', '885,000', '$885k'], more: 'It rises with each credited season, to $1.3M at 7+.' }),
  card({ id: 'ro-ps-pay', topic: 'Rosters', q: 'What was a practice squad player with 2 or fewer seasons paid per week in 2026?', a: '$13,750',
    wrong: ['$9,500', '$18,350', '$25,000'], accept: ['13750', '13,750'] }),
  card({ id: 'ro-vested', topic: 'Rosters', q: 'When are vested veterans (4+ accrued seasons) not subject to waivers?', a: 'When released before the trade deadline',
    wrong: ['Never: everyone goes through waivers', 'Only in the playoffs', 'Only after the season'] }),
  card({ id: 'ro-waiver', topic: 'Rosters', q: 'In season, which team gets first claim on a waived player?', a: 'The team with the worst record',
    wrong: ['The team with the best record', 'The team that claims first', 'His original draft team'] }),

  // Strategy
  card({ id: 's-pos', topic: 'Strategy', q: 'Which positions usually cost the least on the market?', a: 'Running back, off-ball linebacker, safety',
    wrong: ['Quarterback, edge rusher, left tackle', 'Wide receiver and cornerback', 'Edge rusher and cornerback'],
    more: 'Teams pay most for players who throw, rush the passer, protect the QB, catch or cover.' }),
  card({ id: 's-rookie', topic: 'Strategy', q: 'Why are draft picks so valuable under a hard cap?', a: 'A good player on a rookie deal is the cheapest talent in football',
    wrong: ['Rookie contracts don\'t count on the cap', 'Picks can be sold for cash', 'Rookies can\'t be cut'] }),
  card({ id: 's-early', topic: 'Strategy', q: 'Why extend a young star a year early?', a: 'It usually costs less than waiting while the cap and market rise',
    wrong: ['The CBA requires it', 'It removes his dead money', 'It gives the team an extra tag'] }),
  card({ id: 's-qb', topic: 'Strategy', q: 'Why does a QB on a rookie deal matter so much?', a: 'It leaves cap space to spend on the rest of the roster',
    wrong: ['Rookie QBs can\'t be traded', 'His salary doesn\'t count until year 3', 'It adds compensatory picks'] }),
];

export const TRANSACTION_PROMPTS = [
  'What happened? (who, what kind of move, how much)',
  'Why did the team do it? (cap, roster need, age, contract timing)',
  'What does it do to this year\'s cap, and next year\'s?',
];
