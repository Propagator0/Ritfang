import { useEffect, useState } from "react";
import * as api from "./api";
import { Welcome } from "./Welcome";
import { Workspace } from "./Workspace";

export function App() {
  const [project, setProject] = useState<api.Project | null>(null);

  useEffect(() => {
    const saved = localStorage.getItem("theme");
    if (saved) document.documentElement.dataset.theme = saved;

    // The web engine's own right-click menu offers "Reload", which makes no
    // sense here. Keep it only where it helps: copy and paste in text.
    const noMenu = (e: MouseEvent) => {
      if (!(e.target as Element).closest("input, textarea, .page, .old-text")) e.preventDefault();
    };
    window.addEventListener("contextmenu", noMenu);
    return () => window.removeEventListener("contextmenu", noMenu);
  }, []);

  if (!project) return <Welcome onOpen={setProject} />;
  return (
    <Workspace
      key={project.manifest.id}
      project={project}
      onSwitch={setProject}
      onClose={async () => {
        await api.closeProject();
        setProject(null);
      }}
    />
  );
}
