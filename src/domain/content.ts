// Curated Talking Cards library (schema v1). Prompts are Appendix A/B of the
// product brief, kept verbatim with their stable IDs; teasers, formats, tags
// and the lighter pair variants are editorial additions. No runtime generation.
// scripts/generate-sql.ts derives the database seed from this file, and a unit
// test fails if the committed SQL drifts from it.
import type {
  Card,
  CardAction,
  CardFormat,
  Deck,
  DeckId,
  Level,
  MindReadingItem,
  PairInvitation,
  Playfulness,
  Stage,
  StageId,
} from "./types.ts";

export const decks: Deck[] = [
  { id: "lets-laugh", name: "Let's Laugh", purpose: "Humor, absurdity, everyday peculiarities", color: "#b5501d", tint: "#f8c39b" },
  { id: "behind-the-mask", name: "Behind the Mask", purpose: "The person behind the professional role", color: "#8c3d55", tint: "#efbdcb" },
  { id: "the-unspoken", name: "The Unspoken", purpose: "What goes unsaid: patterns, tensions, expectations", color: "#1f2f57", tint: "#9fb2e0" },
  { id: "through-your-eyes", name: "Through Your Eyes", purpose: "Perspective taking and discovering difference", color: "#0f6b6b", tint: "#9edbd3" },
  { id: "lets-disagree", name: "Let's Disagree", purpose: "Safe, productive difference and assumption testing", color: "#a3412a", tint: "#f4bda9" },
  { id: "what-if", name: "What If?", purpose: "Imagination, possibilities, alternative futures", color: "#24679a", tint: "#a9d3f2" },
  { id: "down-the-rabbit-hole", name: "Down the Rabbit Hole", purpose: "Philosophical curiosity, meaning and ambiguity", color: "#3b2f86", tint: "#c3bbf4" },
  { id: "wildcards", name: "Wildcards", purpose: "Interruptions, surprise and changes of frame", color: "#4a2a7a", tint: "#f3d27a" },
];

export const deckById = Object.fromEntries(decks.map((d) => [d.id, d])) as Record<DeckId, Deck>;

// [id, depth, disruption, format, teaser, prompt, tags]
type Row = [string, Level, Level, CardFormat, string, string, string];

const rows: Record<DeckId, Row[]> = {
  "lets-laugh": [
    ["L01", 1, 2, "open", "The office sitcom", "If our team were a sitcom, what would the running gag be?", "humor work-adjacent"],
    ["L02", 1, 3, "open", "The useless feature", "Invent a completely useless feature that would somehow get a standing ovation at a product demo.", "humor imagination"],
    ["L03", 1, 2, "round", "A TED Talk for a mug", "Which ordinary object deserves a dramatic five-minute TED Talk?", "humor everyday"],
    ["L04", 1, 2, "round", "Tiny drama", "What tiny inconvenience turns you into an unnecessarily dramatic person?", "humor self"],
    ["L05", 1, 3, "open", "The meeting trailer", "If meetings came with movie trailers, what would the narrator say about this one?", "humor work-adjacent"],
    ["L06", 1, 2, "round", "A harmless hill", "Which harmless hill are you irrationally willing to die on: mugs, keyboards, snacks or something else?", "humor opinions"],
    ["L07", 1, 2, "round", "Ten years old again", "What would your ten-year-old self find most ridiculous about adult working life?", "humor childhood"],
    ["L08", 1, 2, "round", "The wrong genre", "Give your current week a completely inappropriate genre: detective film, nature documentary, musical or something stranger.", "humor imagination"],
    ["L09", 1, 1, "round", "A hidden talent", "What is your least useful hidden talent?", "humor self"],
    ["L10", 1, 2, "open", "The talking calendar", "If your calendar could talk, what would it complain about?", "humor work-adjacent"],
    ["L11", 1, 3, "open", "An imaginary award", "What imaginary award should exist for the absurd little things people do at work?", "humor work-adjacent"],
    ["L12", 1, 3, "open", "A mascot for 'offline'", "Design a mascot for the phrase \u201cLet's take this offline.\u201d", "humor work-adjacent"],
  ],
  "behind-the-mask": [
    ["B01", 2, 1, "open", "The side that stays home", "What side of you rarely makes it into a work meeting?", "self identity"],
    ["B02", 2, 1, "round", "The younger you", "What did you love doing before you ever thought about having a career?", "childhood self"],
    ["B03", 1, 1, "round", "Twenty minutes, no slides", "What could you talk about for twenty minutes without preparing a single slide?", "interests"],
    ["B04", 2, 2, "open", "A wrong first guess", "What do people sometimes assume about you that turns out to be wrong?", "perception self"],
    ["B05", 1, 1, "round", "Small good moods", "What is a small thing that reliably puts you in a good mood?", "everyday joy"],
    ["B06", 2, 1, "open", "More room for\u2026", "Which version of yourself would you like to give more space to these days?", "self growth"],
    ["B07", 2, 1, "open", "A changed mind", "What have you changed your mind about in the last few years?", "growth"],
    ["B08", 2, 1, "open", "Most like yourself", "When do you feel most like yourself, regardless of what you accomplish?", "self"],
    ["B09", 2, 1, "open", "The compliment that lands", "Which kind of compliment means more to you than people might expect?", "appreciation"],
    ["B10", 1, 2, "round", "Wonderfully mediocre", "What's a skill or hobby you would enjoy being wonderfully mediocre at?", "interests humor"],
    ["B11", 2, 1, "open", "Asking for help", "What makes it easier for you to ask for help?", "support"],
    ["B12", 3, 2, "open", "Armor or you?", "Is there a part of your professional persona that feels more like armor than like you? Share only if you wish.", "identity role"],
  ],
  "the-unspoken": [
    ["U01", 2, 1, "open", "The invisible friction", "What small friction have we learned to live with?", "patterns team"],
    ["U02", 2, 1, "open", "An assumption to check", "Which assumption about how we work together would be worth checking?", "assumptions team"],
    ["U03", 2, 2, "open", "Alignment, decoded", "What do we sometimes call alignment when we really mean something else?", "language team"],
    ["U04", 2, 1, "open", "Reading the silence", "When might silence in a meeting mean curiosity, disagreement, fatigue or something different?", "meetings perception"],
    ["U05", 2, 2, "open", "Easier in chat", "What is easier to write in a chat than to say aloud?", "communication"],
    ["U06", 2, 1, "open", "Both right, still stuck", "Where might two people both be right and still struggle to work together?", "tension perspective"],
    ["U07", 2, 1, "round", "Ask me about my work", "What do we wish others would ask us about our work, instead of assuming they already know?", "recognition"],
    ["U08", 3, 2, "open", "Sooner rather than later", "What is a conversation we might benefit from having sooner rather than later? No names needed.", "tension"],
    ["U09", 2, 2, "open", "A routine past its problem", "Which of our routines might be solving a problem that no longer exists?", "patterns"],
    ["U10", 2, 1, "open", "The pull of expectations", "Where do we feel pulled between two legitimate expectations?", "tension paradox"],
    ["U11", 2, 1, "open", "The uncertain truth", "If we could make one kind of uncertainty easier to admit, what would it be?", "uncertainty"],
    ["U12", 3, 2, "open", "When disagreeing is hard", "What makes disagreement difficult here, if anything? You can answer about conditions rather than people.", "disagreement"],
  ],
  "through-your-eyes": [
    ["E01", 2, 1, "round", "Easy for you", "What might someone else find difficult about something you find easy?", "perspective"],
    ["E02", 1, 2, "open", "The newcomer's eyes", "What would a new person notice about our way of working that we no longer see?", "perspective team"],
    ["E03", 2, 1, "open", "Someone else's good day", "Describe a good day at work from the perspective of a role different from yours. What might you be missing?", "perspective roles"],
    ["E04", 2, 1, "open", "Helpful, redefined", "What does being helpful look like to you, and how might another person define it differently?", "perspective"],
    ["E05", 2, 1, "open", "The question that reframed it", "When has someone else's question made you see a familiar problem differently?", "curiosity"],
    ["E06", 2, 1, "round", "Energizing ambiguity", "What kind of ambiguity energizes you but might frustrate somebody else?", "difference"],
    ["E07", 2, 1, "round", "Before you speak", "What do you wish people understood about how you think before you speak?", "communication"],
    ["E08", 1, 2, "open", "An outsider observes", "Imagine someone from a completely different profession observing our meeting. What would puzzle them?", "humor perspective"],
    ["E09", 1, 1, "open", "The useful pause", "What does a useful pause in a conversation feel like to you?", "listening"],
    ["E10", 2, 2, "open", "Resistance as care", "Where might what looks like resistance actually be care for something important?", "perspective tension"],
    ["E11", 2, 1, "open", "Disagreement as invitation", "What would make a disagreement feel like an invitation rather than an attack?", "disagreement"],
    ["E12", 2, 1, "round", "Listen, don't debate", "Name one assumption you would like to test by listening rather than debating.", "assumptions listening"],
  ],
  "lets-disagree": [
    ["D01", 2, 2, "open", "An 'obvious' rule", "Which supposedly obvious rule of good teamwork would you question?", "assumptions"],
    ["D02", 1, 2, "open", "Short and unresolved", "Would you rather have a short meeting with an unresolved disagreement or a long one with apparent consensus? Why?", "meetings choice"],
    ["D03", 1, 1, "open", "Reliable or spontaneous", "Is reliability more important than spontaneity? In what situations might your answer change?", "values"],
    ["D04", 1, 1, "open", "Fast versus rushed", "What is the difference between moving fast and rushing?", "pace"],
    ["D05", 2, 2, "open", "Is feedback a gift?", "Is feedback always a gift, or does it depend on how and when it is offered?", "feedback"],
    ["D06", 1, 2, "open", "In praise of inefficiency", "When might a little inefficiency be worth protecting?", "values"],
    ["D07", 1, 2, "round", "A questionable convention", "What is a workplace convention you think is overrated?", "conventions"],
    ["D08", 2, 2, "open", "Too harmonious?", "Can a team be too harmonious? What would that look like?", "team paradox"],
    ["D09", 2, 1, "open", "Leave it open", "Should we try to resolve every disagreement, or can some remain open?", "disagreement"],
    ["D10", 1, 2, "open", "Lost in measurement", "What can get lost when we insist on making everything measurable?", "values"],
    ["D11", 1, 1, "open", "Change the plan", "When is changing the plan wiser than following through?", "decisions"],
    ["D12", 3, 2, "open", "Values in tension", "Which two values that matter to us might genuinely conflict, and how could we live with that?", "values paradox"],
  ],
  "what-if": [
    ["W01", 1, 2, "open", "Redesign a convention", "If we could redesign one convention of working together, what would change?", "imagination team"],
    ["W02", 1, 2, "open", "A day without internet", "Imagine this team meets in a cabin with no internet for a day. What would we do differently?", "imagination"],
    ["W03", 1, 2, "open", "The mysterious garden", "If our project were a garden, what would we plant, prune or simply leave alone?", "metaphor"],
    ["W04", 1, 3, "open", "An alien's meeting", "Invent a meeting format that would make an alien want to join.", "humor imagination"],
    ["W05", 1, 2, "round", "A day for curiosity", "If one workday each month could be dedicated entirely to curiosity, what would you explore?", "curiosity"],
    ["W06", 2, 2, "open", "Celebrated mind-changes", "What would we do differently if changing our minds were celebrated rather than explained away?", "culture"],
    ["W07", 1, 3, "open", "Another century", "If this team existed in another century, what would its unlikely profession be?", "humor imagination"],
    ["W08", 2, 1, "round", "The future newcomer", "Imagine a future colleague telling a story about how we worked together. What would you hope they say?", "legacy"],
    ["W09", 2, 2, "open", "Nobody to impress", "What could we make simpler if we were not trying to impress anyone?", "simplicity"],
    ["W10", 1, 2, "round", "A borrowed ability", "If you could borrow one ability from a fictional character, which would make life more interesting?", "imagination"],
    ["W11", 1, 2, "open", "The useless experiment", "What would an experiment with no useful outcome still be worth doing for?", "play"],
    ["W12", 2, 2, "open", "A surprising version of us", "Imagine a version of this team that surprises us in a good way. What's one detail that is different?", "imagination team"],
  ],
  "down-the-rabbit-hole": [
    ["R01", 1, 1, "open", "Changing your mind", "When is changing your mind a sign of strength?", "philosophy"],
    ["R02", 1, 1, "open", "Time well spent", "What makes a conversation feel like time well spent?", "philosophy conversation"],
    ["R03", 2, 1, "open", "Understood or agreed", "Is being understood the same as being agreed with?", "philosophy"],
    ["R04", 1, 2, "open", "The art of not optimizing", "Which things in life improve precisely because they are not optimized?", "philosophy"],
    ["R05", 1, 1, "open", "Curious, not solving", "Can you be curious about something without wanting to solve it?", "curiosity"],
    ["R06", 2, 1, "open", "Belonging or fitting in", "What is the difference between belonging and fitting in?", "belonging"],
    ["R07", 2, 2, "open", "If a machine did it", "If a machine could do your work perfectly, what would still matter to you about doing it?", "meaning work"],
    ["R08", 2, 1, "open", "Uncertain promises", "What makes a promise meaningful when the future is uncertain?", "philosophy"],
    ["R09", 1, 2, "open", "Why we play", "Is play valuable because it produces something, or because it doesn't have to?", "play"],
    ["R10", 1, 1, "round", "The remarkable ordinary", "What is something ordinary that becomes remarkable when you really pay attention to it?", "attention"],
    ["R11", 2, 1, "open", "Changed, not informed", "How do you know when you have learned something that changed you, not just informed you?", "learning"],
    ["R12", 3, 2, "open", "Nobody keeping score", "What does a worthwhile life look like when nobody is keeping score? Share as much or as little as you like.", "meaning"],
  ],
  wildcards: [
    ["X01", 1, 3, "open", "Plot twist", "Plot Twist: forget the current question. What would be a more interesting one?", "reframe"],
    ["X02", 1, 3, "open", "Reverse the room", "Reverse the Room: explore the opposite of a harmless opinion you normally hold, just for a moment.", "play"],
    ["X03", 2, 2, "self-first", "A beautiful failure", "A Beautiful Failure: tell a low-stakes story about something that went wrong and became funny later.", "story"],
    ["X04", 1, 2, "self-first", "Two truths, no lie", "Two Truths, No Lie: offer two ordinary facts about yourself that sound unlikely together.", "self play"],
    ["X05", 1, 2, "open", "The new host", "The New Host: invite a willing person to choose a completely different deck.", "reframe"],
    ["X06", 1, 3, "open", "The tiny museum", "The Tiny Museum: nominate an imaginary exhibit that captures the mood of the day.", "imagination"],
    ["X07", 1, 3, "open", "Forbidden format", "Forbidden Format: answer the next harmless question as a movie title, weather forecast or fictional headline.", "play"],
    ["X08", 1, 2, "open", "A better question", "The Better Question: ask a follow-up that nobody has thought to ask yet.", "curiosity"],
    ["X09", 1, 2, "open", "A moment of nothing", "A Moment of Nothing: take a short quiet pause if everyone wants one; then decide what feels interesting.", "quiet"],
    ["X10", 1, 2, "round", "An imaginary career", "Parallel Lives: imagine a completely different career for yourself, just for fun.", "imagination"],
    ["X11", 3, 3, "open", "The elephant", "The Elephant: what might be worth discussing that our current topic leaves out? No obligation to answer.", "tension"],
    ["X12", 2, 1, "open", "Compliment the invisible", "Compliment the Invisible: name a small, overlooked contribution that you appreciate, without requiring anyone to respond.", "appreciation"],
    ["X13", 2, 3, "open", "Break the script", "Break the Script: which professional convention could we suspend for the next few minutes without harming anyone?", "conventions"],
    ["X14", 1, 2, "open", "The other lens", "Switch the Lens: look at our current topic from the perspective of a future newcomer.", "perspective"],
    ["X15", 1, 3, "pair", "Surprise pair", "Surprise Pair: invite a willing pair to invent a spectacularly unnecessary collaboration.", "pair"],
    ["X16", 1, 2, "open", "Permission to pass", "Permission to Pass: leave the current question unanswered and choose something entirely different.", "reframe"],
  ],
};

const wildcardActions: Record<string, CardAction> = { X05: "choose-deck", X15: "pair", X16: "choose-deck" };

function splitTitle(text: string): { title?: string; text: string } {
  const i = text.indexOf(": ");
  if (i < 0) return { text };
  const body = text.slice(i + 2);
  return { title: text.slice(0, i), text: body.charAt(0).toUpperCase() + body.slice(1) };
}

export const cards: Card[] = (Object.keys(rows) as DeckId[]).flatMap((deck) =>
  rows[deck].map(([id, depth, disruption, format, teaser, prompt, tags]) => {
    const { title, text } = deck === "wildcards" ? splitTitle(prompt) : { title: undefined, text: prompt };
    // Public (visible) curiosity choices never use sensitive material.
    const publicChoiceOk = depth <= 2 && deck !== "the-unspoken";
    const card: Card = {
      id,
      schemaVersion: 1,
      deck,
      title,
      text,
      teaser,
      depth,
      disruption,
      mechanics: publicChoiceOk ? ["classic-draw", "follow-your-curiosity"] : ["classic-draw"],
      format,
      minPlayers: 2,
      maxPlayers: 12,
      tags: tags.split(" "),
      source: "curated",
      action: wildcardActions[id],
    };
    return card;
  }),
);

export const cardById = Object.fromEntries(cards.map((c) => [c.id, c])) as Record<string, Card>;

const mind = (
  id: string,
  deck: DeckId,
  prompt: string,
  labels: string[],
  followUp: string,
  depth: Level = 1,
): MindReadingItem => ({
  id,
  schemaVersion: 1,
  deck,
  prompt,
  options: labels.map((label, i) => ({ id: `${id}-${"abcd"[i]}`, label })),
  followUp,
  depth,
  disruption: 2,
  reveal: "aggregate",
});

export const mindReading: MindReadingItem[] = [
  mind("M01", "lets-laugh", "If our team's week were a weather forecast, what would it be?", ["Sunshine", "Scattered showers", "Mysterious fog", "Dramatic thunder"], "What made you choose that?"),
  mind("M02", "lets-laugh", "Which mascot should represent the universal meeting experience?", ["A caffeinated owl", "A curious octopus", "A sleepy cat", "A determined duck"], "What would its catchphrase be?"),
  mind("M03", "behind-the-mask", "Which little luxury would you choose for a free afternoon?", ["A long walk", "A good book", "Making something", "Absolutely nothing"], "What does that choice give you?"),
  mind("M04", "through-your-eyes", "Which meeting convention would you most enjoy experimenting with?", ["More pauses", "Fewer slides", "More questions", "Shorter openings"], "What would be the trade-off?"),
  mind("M05", "lets-disagree", "What makes a decision feel most satisfying to you?", ["Clarity", "Speed", "Shared understanding", "Room to revise"], "Where might these priorities conflict?"),
  mind("M06", "what-if", "Pick a completely fictional office addition.", ["A treehouse", "A secret library", "A nap observatory", "A room with no clocks"], "What would you use it for?"),
  mind("M07", "down-the-rabbit-hole", "Which would you choose a little more of?", ["Wonder", "Patience", "Courage", "Room for uncertainty"], "Why that one today?", 2),
  mind("M08", "what-if", "What kind of story would you like the next chapter of this project to feel like?", ["An expedition", "A craft workshop", "A comedy", "A mystery"], "What's one feature of that story?"),
];

export const mindById = Object.fromEntries(mindReading.map((m) => [m.id, m])) as Record<string, MindReadingItem>;

export const pairInvitations: PairInvitation[] = [
  { id: "P01", schemaVersion: 1, deck: "behind-the-mask", text: "Find up to three things you have in common that have nothing to do with work. One is enough.", lighter: "Find just one thing you have in common outside work." },
  { id: "P02", schemaVersion: 1, deck: "lets-laugh", text: "Invent a business together that nobody actually needs. Give it a name.", lighter: "Just name a business that nobody needs." },
  { id: "P03", schemaVersion: 1, deck: "through-your-eyes", text: "Each describe a tiny thing that makes a conversation easier for you. Notice what differs.", lighter: "Name one tiny thing each. No need to compare." },
  { id: "P04", schemaVersion: 1, deck: "what-if", text: "Imagine you are opening a museum together. What absurd subject does it celebrate?", lighter: "Just give the museum a name." },
  { id: "P05", schemaVersion: 1, deck: "behind-the-mask", text: "Tell each other one low-stakes thing about yourselves that might be surprising.", lighter: "Swap a favourite snack instead." },
  { id: "P06", schemaVersion: 1, deck: "down-the-rabbit-hole", text: "Each choose one thing you would love to have more time to be curious about.", lighter: "Name one topic each. No explanation needed." },
  { id: "P07", schemaVersion: 1, deck: "lets-laugh", text: "Create a two-person superhero team with two very unimpressive powers.", lighter: "Just name the superhero team." },
  { id: "P08", schemaVersion: 1, deck: "what-if", text: "Pick two fictional places you would both like to visit; invent a way to travel between them.", lighter: "Name one fictional place each." },
];

export const pairById = Object.fromEntries(pairInvitations.map((p) => [p.id, p])) as Record<string, PairInvitation>;

export const stages: Stage[] = [
  { id: "arrival", name: "Arrival", intent: "Cross the threshold from the work meeting into a different kind of encounter.", decks: ["lets-laugh"], maxDepth: 1, mechanic: "mind-reading", invitations: { 15: 1, 30: 1, 60: 2 } },
  { id: "opening", name: "Opening", intent: "Discover the people in the room.", decks: ["lets-laugh", "behind-the-mask"], mechanic: "follow-your-curiosity", invitations: { 15: 1, 30: 2, 60: 3 } },
  { id: "exploring", name: "Exploring", intent: "Notice what matters and compare perspectives.", decks: ["through-your-eyes", "what-if", "the-unspoken"], invitations: { 15: 1, 30: 2, 60: 3 } },
  { id: "encountering", name: "Encountering", intent: "Make room for difference, or deeper reflection if wanted.", decks: ["lets-disagree", "down-the-rabbit-hole"], mechanic: "unexpected-connection", invitations: { 15: 1, 30: 2, 60: 3 } },
  { id: "closing", name: "Closing", intent: "End intentionally. Name what is worth carrying forward, or simply leave.", decks: [], invitations: { 15: 1, 30: 1, 60: 1 } },
];

export const stageById = Object.fromEntries(stages.map((s) => [s.id, s])) as Record<StageId, Stage>;

export const formatLabels: Record<CardFormat, string> = {
  open: "Open floor",
  round: "Go around, pass anytime",
  pair: "In pairs",
  "self-first": "Whoever drew it starts",
};

export const depthOptions: { value: Level; label: string; detail: string }[] = [
  { value: 1, label: "Keep it light", detail: "Low-disclosure cards only" },
  { value: 2, label: "A little deeper", detail: "Light and personally reflective cards" },
  { value: 3, label: "Open to depth", detail: "Includes sensitive cards, only if everyone agrees" },
];

export const playfulnessOptions: { value: Playfulness; label: string }[] = [
  { value: "gentle", label: "Gentle" },
  { value: "mixed", label: "Mixed" },
  { value: "experimental", label: "Experimental" },
];
