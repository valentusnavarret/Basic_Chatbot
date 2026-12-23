import { resolveDemoIntentFromText } from "../src/assistant";
import { ChatMessage } from "../src/types";

const cases: Array<{text:string; expected:string; history?:ChatMessage[]}> = [
  ...["cuánto está","cuanto esta","¿y cuánto está?","¿a cuánto?","cuánto sale","cuanto cuesta","qué precio tiene","qué valor tiene","cuánto vale","cuánto cobran","cuánto sería","cuánto tengo que pagar","y el precio?","y de cuánto estamos hablando?","qué sale?","cuál es el costo?","me decís el precio","precio por favor","cuánto cuesta el chatbot","cuánto sale el servicio","cuánto tendría que invertir","qué presupuesto manejan","cuánto me cobrarían","y cuánto me saldría","a qué precio lo ofrecen"].map(text=>({text,expected:"price"})),
  ...["qué es un chatbot","que es un cahtto","qué significa chatbot","cómo funciona","cómo funciona eso","explicame qué es","contame qué es un bot","qué hace un chatbot","para qué sirve un chatbot","qué sería un chatbot"].map(text=>({text,expected:"what_is"})),
  ...["¿y solamente eso?","qué más puede hacer?","qué otras funciones tiene?","hay algo más?","puede hacer otras cosas?","además de responder qué hace?","solo responde preguntas?","nada más que eso?","qué más ofrece?","puede hacer algo más?"].map(text=>({text,expected:"more_capabilities"})),
  ...["tengo una mecánica","me dedico a la mecánica de autos","vendo zapatillas","tengo una tienda de ropa","trabajo en gastronomía","tengo un taller","vendo por Instagram","soy peluquero","tengo un restaurante","atiendo clientes todo el día"].map(text=>({text,expected:"industry_shared"})),
  ...["hola","buenas","buen día","buenas tardes","buenas noches"].map(text=>({text,expected:"greeting"})),
  ...["cómo me comunico","pasame el teléfono","dame el contacto","quiero llamar","con quién puedo hablar"].map(text=>({text,expected:"contact"})),
  ...["no me interesa","no gracias","no quiero","por ahora no","dejalo, gracias"].map(text=>({text,expected:"not_interested"})),
  ...["y en mi caso?","eso me serviría?","cómo sería para mí?","y para mi negocio?","cómo me ayudaría?"].map(text=>({text,expected:"benefits"})),
  ...["tiene conexión con mi sistema?","se puede integrar a medida?","puede conectarse con mi sistema propio?","necesito algo personalizado","puede integrarse?"].map(text=>({text,expected:"custom_request"})),
  ...["me parece caro","no sé si me conviene","tengo dudas","lo voy a pensar","no estoy seguro"].map(text=>({text,expected:"objection"})),
];

const history: ChatMessage[] = [
  {role:"user",content:"Quiero saber cómo me ayudaría un chatbot en mi negocio."},
  {role:"assistant",content:"Un chatbot puede responder consultas frecuentes y orientar a tus clientes."}
];
let failures = 0;
for (const item of cases) {
  const actual = resolveDemoIntentFromText(item.history || history, item.text);
  if (actual !== item.expected) {
    failures++;
    console.error(`FAIL ${JSON.stringify(item.text)}: esperado=${item.expected}, obtenido=${actual}`);
  }
}
console.log(`Pruebas de intención: ${cases.length - failures}/${cases.length} correctas.`);
if (failures) process.exitCode = 1;
