import "dotenv/config";
import OpenAI from "openai";

if (!process.env.OPENAI_API_KEY) {
  throw new Error("OPENAI_API_KEY is not set. Add it to .env or set it in the terminal.");
}

const client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

async function main() {
  const models = [
   // "gpt-6.3-astra",
 //   "gpt-6.2-sol",
 //   "gpt-6.1-terra",
    "gpt-6-luna",
    
  ] as const;
  const input = "Write a one-sentence bedtime story about a unicorn.";

  for (const model of models) {
    try {
      const response = await client.responses.create({ model, input });
      console.log(`\n${model}\n${response.output_text}`);
    } catch (error: unknown) {
      console.error(`Request for ${model} failed:`, error);
      process.exitCode = 1;
    }
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
