import next from "eslint-config-next/core-web-vitals";

// React Compiler rules that are new in eslint-config-next 16. The dashboard does not use the compiler.
export default [...next, {
  rules: {
    "react-hooks/immutability": "off",
    "react-hooks/purity": "off",
    "react-hooks/set-state-in-effect": "off",
  },
}];
