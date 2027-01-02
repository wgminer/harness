import { ClaudeLogo, Cube, GoogleLogo, OpenAiLogo } from "../ui/icons";
import { modelProvider } from "./codeSession";

/** The logo of the company behind a model, or a cube when it isn't one Harness offers. */
export function ModelIcon({ model, size }: { model: string; size: number }) {
  switch (modelProvider(model)) {
    case "openai":
      return <OpenAiLogo size={size} />;
    case "claude":
      return <ClaudeLogo size={size} />;
    case "google":
      return <GoogleLogo size={size} />;
    default:
      return <Cube size={size} />;
  }
}
