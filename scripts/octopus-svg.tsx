import { renderToStaticMarkup } from "react-dom/server";
import { Octopus } from "../src/renderer/src/Octopus";

/** The resting octopus as plain SVG markup (input of `scripts/icons.cjs`). */
export const svg = renderToStaticMarkup(<Octopus mood="idle" />).replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" ');
