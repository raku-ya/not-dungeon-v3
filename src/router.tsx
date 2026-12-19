import { Router, Route, Navigate } from "@solidjs/router";
import { Component, lazy } from "solid-js";
import Layout from "./layout";

const Home = lazy(() => import("./app/routes/home"));
const CreateScenario = lazy(() => import("./app/routes/create-scenario"));
const EditScenario = lazy(() =>
  import("./app/features/edit-scenario").then((m) => ({
    default: m.EditScenario,
  })),
);
const CreatePlugin = lazy(() =>
  import("./app/features/plugin-editor").then((m) => ({
    default: m.CreatePlugin,
  })),
);
const EditPlugin = lazy(() =>
  import("./app/features/plugin-editor").then((m) => ({
    default: m.EditPlugin,
  })),
);
const Play = lazy(() => import("./app/routes/play"));

const App: Component = () => {
  return (
    <Router root={Layout}>
      <Route path={"/"} component={Home} />
      <Route path={"/create-scenario"} component={CreateScenario} />
      <Route
        path={"/edit-scenario/"}
        component={() => <Navigate href={"/"} />}
      />
      <Route path={"/edit-scenario/:id"} component={EditScenario} />
      <Route path={"/create-plugin"} component={CreatePlugin} />
      <Route
        path={"/edit-plugin/"}
        component={() => <Navigate href={"/"} />}
      />
      <Route path={"/edit-plugin/:id"} component={EditPlugin} />
      <Route path={"/play/"} component={() => <Navigate href={"/"} />} />
      <Route path={"/play/:id"} component={Play} />
    </Router>
  );
};

export default App;
