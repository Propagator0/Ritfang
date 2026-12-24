import { useEffect, useState } from "react";
import * as api from "./api";
import { Welcome } from "./Welcome";
import { Workspace } from "./Workspace";

export function App() {
  const [project, setProject] = useState<api.Project | null>(null);

  useEffect(() => {
    const saved = localStorage.getItem("theme");
    if (saved) document.documentElement.dataset.theme = saved;
  }, []);

  if (!project) return <Welcome onOpen={setProject} />;
  return (
    <Workspace
      key={project.manifest.id}
      project={project}
      onClose={async () => {
        await api.closeProject();
        setProject(null);
      }}
    />
  );
}
