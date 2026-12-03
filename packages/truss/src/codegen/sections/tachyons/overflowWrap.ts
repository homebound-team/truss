import { CreateMethodsFn } from "src/codegen/config";
import { newMethodsForProp } from "src/codegen/methods";

// https://developer.mozilla.org/en-US/docs/Web/CSS/overflow-wrap
export const overflowWrap: CreateMethodsFn = () =>
  newMethodsForProp(
    "overflowWrap",
    {
      ovwn: "normal",
      ovwbw: "break-word",
      ovwa: "anywhere",
    },
    "ovw",
  );
