/** @jsxImportSource @jgengine/core/ui/jsx */
import { expect, test } from "bun:test";
import { act, useState } from "@jgengine/core/ui/jsx";
import { Root } from "@jgengine/core/ui/jsx/reconciler";
import { RuneNode, nativeTreeHost } from "@jgengine/core/ui/rune/nativeTree";

import { BackendClient } from "./client";
import definition from "./fixtures/notesBackend";
import { BackendHost } from "./host";
import { BackendProvider, useQuery } from "./react";
import { anyApi } from "./server";
import { bunSqlDriver } from "./test";

test("api references are the same object on every read", () => {
  expect(anyApi.notes.all).toBe(anyApi.notes.all);
});

test("re-rendering a component keeps its query subscription", async () => {
  const host = new BackendHost(definition, { sql: bunSqlDriver(), secret: "react-test-secret-0123456789abcdefghij", setAlarm: () => {} });
  const sent: string[] = [];
  const client = new BackendClient("http://backend.test", {
    webSocket: () => {
      const socket = {
        readyState: 1,
        onopen: null as (() => void) | null,
        onclose: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onmessage: null as ((event: { data: unknown }) => void) | null,
        send: (text: string) => {
          sent.push(text);
          connection.message(text);
        },
        close: () => connection.close(),
      };
      const connection = host.connect({ send: (text) => queueMicrotask(() => socket.onmessage?.({ data: text })), close: () => socket.close() });
      queueMicrotask(() => socket.onopen?.());
      return socket;
    },
  });
  let rerender = () => {};
  let seen: unknown;
  function Count() {
    const [, setTick] = useState(0);
    rerender = () => setTick((tick) => tick + 1);
    seen = useQuery(anyApi.notes.all, {});
    return null;
  }
  const root = new Root(nativeTreeHost(() => {}), new RuneNode("container"));
  await act(() => root.render(<BackendProvider client={client}><Count /></BackendProvider>));
  await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  for (let i = 0; i < 5; i++) await act(() => rerender());
  await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  expect(seen).toBe(0);
  expect(sent.filter((frame) => frame.includes('"t":"sub"'))).toHaveLength(1);
  await act(() => root.render(null));
  client.close();
});
