import { useEffect, useState } from "react";
import { testnet } from "./lib/chain";

export function App() {
  const [block, setBlock] = useState<bigint>();
  useEffect(() => {
    testnet.getBlockNumber().then(setBlock);
  }, []);
  return (
    <main className="page">
      <h1 className="headline">Gaz ücretine kasko.</h1>
      <p>Monad testnet bloğu: {block?.toString() ?? "…"}</p>
    </main>
  );
}
