/** @jsxImportSource @jgengine/core/ui/jsx */
import { createContext, useContext, useState } from "@jgengine/core/ui/jsx";
import { useRuneViewport } from "@jgengine/core/ui/rune/elements.view";
import { RuneAction, RuneField, RuneLabel, RuneRoot, RuneView } from "@jgengine/core/ui/rune/primitives.view";
import { BODY, DISPLAY, harborTheme } from "../game/ui/theme";

export type CrewConnection = { endpoint: string; roomId: string; userId: string; token: string };
export const CrewDoorContext = createContext<{ enter(): void; leave(): void; joined: boolean } | null>(null);
export const useCrewDoor = () => useContext(CrewDoorContext);

export function CrewDoor({ join, back, status = "" }: {
  join(input: CrewConnection): void;
  back(): void;
  status?: string;
}) {
  const { width } = useRuneViewport();
  const [endpoint, setEndpoint] = useState("ws://127.0.0.1:8080/ws");
  const [roomId, setRoom] = useState("vells");
  const [pass, setPass] = useState("");
  const [localError, setError] = useState("");
  const field = (label: string, value: string, change: (value: string) => void, secret = false) =>
    <RuneView gap={2}>
      <RuneLabel value={label} family={BODY} size={15} weight={800} color="#402b22" />
      <RuneField value={value} label={label} onChange={change} secret={secret} minHeight={42}
        fill="#fff4db" color="#221d1a" border={{ color: "#164a42", width: 2 }} padding={[7, 9, 7, 9]} />
    </RuneView>;
  return <RuneRoot theme={harborTheme} layer={65}>
    <RuneView anchor="fill" modal fill="#163d33ec" onBack={back}>
      <RuneView anchor="center" width={Math.min(width - 28, 388)} gap={10} padding={16} fill="#f3d6a8"
        border={{ color: "#412b22", width: 2 }} shadow={{ color: "#17130ccc", x: 6, y: 8, blur: 0 }}>
        <RuneLabel value="VELL’S • CREW ENTRANCE" family={DISPLAY} color="#872e26" size={29} />
        <RuneLabel value="Sign in with the private seat pass your host gave you." family={BODY} size={15} color="#402b22" />
        {field("Room address", endpoint, setEndpoint)}
        {field("Room name", roomId, setRoom)}
        {field("Private seat pass", pass, setPass, true)}
        {status || localError ? <RuneLabel value={status || localError} color="#872e26" family={BODY} size={15} weight={800} /> : null}
        <RuneView layout="row" gap={10}>
          <RuneAction variant="action" label="Join the shift" run={() => {
            const match = /^(seat[1-4])\.([A-Za-z0-9_-]{32})$/.exec(pass.trim());
            if (match === null) { setError("That seat pass isn’t complete."); return; }
            setError("");
            join({ endpoint: endpoint.trim(), roomId: roomId.trim(), userId: match[1]!, token: match[2]! });
          }}><RuneLabel value="JOIN SHIFT" family={DISPLAY} size={19} color="#221d1a" /></RuneAction>
          <RuneAction variant="quiet" label="Back to solo" run={back}><RuneLabel value="SOLO" family={DISPLAY} size={19} color="#fff2cf" /></RuneAction>
        </RuneView>
      </RuneView>
    </RuneView>
  </RuneRoot>;
}
