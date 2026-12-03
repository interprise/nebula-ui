import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Tree, Input, Dropdown, App, Button, Popover, Typography } from 'antd';
import {
  FolderOutlined,
  FolderOpenOutlined,
  PlusOutlined,
  SearchOutlined,
  EditOutlined,
  DeleteOutlined,
} from '@ant-design/icons';
import type { DataNode, EventDataNode } from 'antd/es/tree';
import * as api from '../services/api';
import type { CdmsCercaNode, CdmsNode } from '../services/api';
import { useFeedback } from '../hooks/feedback';
import { annullaADestra } from './annullaADestra';

interface CdmsTreeProps {
  collapsed: boolean;
  onFolderClick: (cdmsId: string, folderName: string) => void;
}

/** Convert server CdmsNode to Ant Design DataNode */
function toDataNode(node: CdmsNode): DataNode {
  return {
    key: node.cdmsId,
    title: node.text,
    isLeaf: !!node.leaf,
    icon: (props: { expanded?: boolean }) =>
      props.expanded ? <FolderOpenOutlined /> : <FolderOutlined />,
    // Store server data for context menu
    ...({ cdmsData: node } as unknown as Record<string, unknown>),
  };
}

/** Walk tree to find a node by key and update it */
function updateTreeNode(
  nodes: DataNode[],
  key: React.Key,
  updater: (node: DataNode) => DataNode,
): DataNode[] {
  return nodes.map((n) => {
    if (n.key === key) return updater(n);
    if (n.children) return { ...n, children: updateTreeNode(n.children, key, updater) };
    return n;
  });
}

/**
 * L'albero filtrato dalla risposta di CdmsCerca (SXADV-6327): i nodi arrivano coi padri
 * prima dei figli. Sono aperti solo i padri, che mostrano le sole sottocartelle che portano
 * a una trovata; una trovata resta chiusa e si apre a richiesta come nell'albero normale.
 */
function alberoDaRicerca(nodes: CdmsCercaNode[]): { nodi: DataNode[]; espanse: React.Key[] } {
  const perId = new Map<string, DataNode>();
  const radici: DataNode[] = [];
  const espanse: React.Key[] = [];
  for (const n of nodes) {
    const nodo = toDataNode(n);
    perId.set(n.cdmsId, nodo);
    const padre = n.parentId != null ? perId.get(n.parentId) : undefined;
    if (!padre) {
      radici.push(nodo);
      continue;
    }
    if (!padre.children) {
      padre.children = [];
      espanse.push(padre.key);
    }
    padre.children.push(nodo);
  }
  return { nodi: radici, espanse };
}

/**
 * Le cartelle i cui figli sono gia' nell'albero, per la prop loadedKeys di rc-tree: il suo
 * stato interno ricorda le cartelle caricate anche quando cambia l'albero mostrato, e una
 * cartella arrivata senza figli dal filtro (o tornata nell'albero normale) si apriva vuota
 * senza chiedere niente al server. Derivate dai dati, valgono per l'albero mostrato.
 */
function chiaviCaricate(nodes: DataNode[], out: React.Key[] = []): React.Key[] {
  for (const n of nodes) {
    if (n.children) {
      out.push(n.key);
      chiaviCaricate(n.children, out);
    }
  }
  return out;
}

/**
 * Toglie una cartella eliminata. Una madre rimasta senza figli: nell'albero normale torna
 * foglia (SXADV-6327.B); nel filtro no, perche' li' mostrava solo i figli che portavano a
 * una trovata, e torna da caricare a richiesta. In tutti e due i casi si richiude.
 */
function togliCartella(nodes: DataNode[], key: React.Key, filtro: boolean): { nodi: DataNode[]; svuotate: Set<React.Key> } {
  const svuotate = new Set<React.Key>();
  const togli = (ns: DataNode[]): DataNode[] =>
    ns.filter((n) => n.key !== key).map((n) => {
      if (!n.children) return n;
      const children = togli(n.children);
      if (children.length === 0 && n.children.length > 0) {
        svuotate.add(n.key);
        return filtro ? { ...n, children: undefined, isLeaf: false } : { ...n, children, isLeaf: true };
      }
      return { ...n, children };
    });
  return { nodi: togli(nodes), svuotate };
}

// Identita' stabili per il filtro in attesa della prima risposta.
const NESSUNA: DataNode[] = [];
const NESSUNA_CHIAVE: React.Key[] = [];

const CdmsTree: React.FC<CdmsTreeProps> = ({ collapsed, onFolderClick }) => {
  // Context-aware modal so it inherits the ConfigProvider CSS-var theme; the
  // static antd imports render invisibly under it. (SXADV-5542)
  const { modal } = App.useApp();
  const feedback = useFeedback();
  const [treeData, setTreeData] = useState<DataNode[]>([]);
  const [expandedKeys, setExpandedKeys] = useState<React.Key[]>([]);
  const [selectedKeys, setSelectedKeys] = useState<React.Key[]>([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [, setLoading] = useState(true);
  const [filter, setFilter] = useState('');
  const [contextMenu, setContextMenu] = useState<{
    node: DataNode;
    x: number;
    y: number;
  } | null>(null);
  const filterTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [debouncedFilter, setDebouncedFilter] = useState('');
  // Il risultato del filtro vive a parte: tolto il filtro torna l'albero com'era, con le
  // sue cartelle aperte e i figli gia' caricati (SXADV-6327).
  const [filtrato, setFiltrato] = useState<{
    testo: string;
    nodi: DataNode[];
    espanse: React.Key[];
    troppi: boolean;
  } | null>(null);
  const testoFiltro = debouncedFilter.trim();
  const treeRef = useRef(treeData);
  treeRef.current = treeData;
  const inFiltro = testoFiltro !== '';
  // Col menu compresso l'albero sta in un riquadro a comparsa (SXADV-5789.2).
  const [riquadroAperto, setRiquadroAperto] = useState(false);

  // Load roots on mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const resp = await api.cdmsGetRoots();
        if (cancelled) return;
        setIsAdmin(resp.admin);
        setTreeData(resp.nodes.map(toDataNode));
      } catch (e) {
        feedback.error(`Errore caricamento documentale: ${e}`);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
    // Solo al montaggio: `feedback` e' un appiglio stabile di App.useApp(),
    // metterlo qui direbbe che questo caricamento puo' ripartire — e se un
    // domani non fosse piu' stabile ripartirebbe davvero.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Debounce filter
  const handleFilterChange = useCallback((value: string) => {
    if (filterTimerRef.current) clearTimeout(filterTimerRef.current);
    if (!value) {
      setFilter('');
      setDebouncedFilter('');
      return;
    }
    setFilter(value);
    filterTimerRef.current = setTimeout(() => {
      setDebouncedFilter(value);
    }, 300);
  }, []);

  // Il filtro lo fa il server: una richiesta per testo stabilizzato, nessuna navigazione
  // dell'albero. Una risposta arrivata dopo che il testo e' cambiato si scarta.
  useEffect(() => {
    if (!testoFiltro) {
      setFiltrato(null);
      return;
    }
    let superata = false;
    api.cdmsCerca(testoFiltro).then(
      (resp) => {
        if (superata) return;
        setFiltrato({ testo: testoFiltro, troppi: !!resp.troppi, ...alberoDaRicerca(resp.nodes ?? []) });
      },
      (e) => {
        if (!superata) feedback.error(`Errore ricerca cartelle: ${e}`);
      },
    );
    return () => { superata = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- feedback e' stabile (vedi sopra)
  }, [testoFiltro]);

  const displayData = inFiltro ? (filtrato?.nodi ?? NESSUNA) : treeData;
  const displayExpandedKeys = inFiltro ? (filtrato?.espanse ?? NESSUNA_CHIAVE) : expandedKeys;
  const displayLoadedKeys = useMemo(() => chiaviCaricate(displayData), [displayData]);
  const setEspanse = useCallback((keys: React.Key[]) => {
    if (inFiltro) setFiltrato((f) => f && { ...f, espanse: keys });
    else setExpandedKeys(keys);
  }, [inFiltro]);

  // Le modifiche ai dati (figli caricati, cartella nuova, rinominata, eliminata) valgono
  // per tutti e due gli alberi: tolto il filtro, quello normale le mostra gia'.
  const aggiornaAlberi = useCallback((fn: (nodes: DataNode[]) => DataNode[]) => {
    setTreeData(fn);
    setFiltrato((f) => f && { ...f, nodi: fn(f.nodi) });
  }, []);
  const togliEspanse = useCallback((via: (k: React.Key) => boolean) => {
    setExpandedKeys((prev) => prev.filter((k) => !via(k)));
    setFiltrato((f) => f && { ...f, espanse: f.espanse.filter((k) => !via(k)) });
  }, []);

  // Lazy load children on expand
  const onLoadData = useCallback(async (node: EventDataNode<DataNode>) => {
    if (node.children && node.children.length > 0) return; // already loaded
    const cdmsData = (node as unknown as { cdmsData: CdmsNode }).cdmsData;
    if (!cdmsData) return;
    try {
      const children = await api.cdmsGetChildren(cdmsData.cdmsId);
      const childNodes = children.map(toDataNode);
      aggiornaAlberi((prev) =>
        updateTreeNode(prev, node.key, (n) => ({
          ...n,
          children: childNodes,
          isLeaf: childNodes.length === 0,
        })),
      );
      // Una cartella senza sottocartelle diventa foglia e perde la freccia: se
      // restasse fra le espanse avrebbe l'icona aperta e niente per richiuderla
      // (SXADV-6327.B). Si richiude da sola.
      if (childNodes.length === 0) togliEspanse((k) => k === node.key);
    } catch (e) {
      feedback.error(`Errore espansione nodo: ${e}`);
    }
  }, [feedback, aggiornaAlberi, togliEspanse]);

  // Node click → open document list filtered by this folder
  const onSelect = useCallback(
    (_keys: React.Key[], info: { node: EventDataNode<DataNode> }) => {
      // Non `keys`: riclicando la cartella gia' selezionata arriva vuoto, e invece
      // deve riportare alla sua lista, come nel legacy.
      const node = info.node;
      setSelectedKeys([node.key]);
      const title = String(node.title);
      const cdmsId = String(node.key);
      setRiquadroAperto(false);
      onFolderClick(cdmsId, title);
    },
    [onFolderClick],
  );

  // Right-click context menu
  const onRightClick = useCallback(
    ({ event, node }: { event: React.MouseEvent; node: EventDataNode<DataNode> }) => {
      event.preventDefault();
      event.stopPropagation();
      const cdmsData = (node as unknown as { cdmsData: CdmsNode }).cdmsData;
      if (!cdmsData?.editable && !isAdmin) return; // not editable
      setContextMenu({ node, x: event.clientX, y: event.clientY });
    },
    [isAdmin],
  );

  // Close context menu on any click
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    document.addEventListener('click', close, { once: true });
    return () => document.removeEventListener('click', close);
  }, [contextMenu]);

  // Reload children of a node (after mutation)
  const reloadNode = useCallback(async (cdmsId: string) => {
    try {
      const children = await api.cdmsGetChildren(cdmsId);
      const childNodes = children.map(toDataNode);
      aggiornaAlberi((prev) =>
        // isLeaf segue i figli: una foglia a cui si aggiunge una cartella deve
        // riavere la freccia per richiudersi, e viceversa (SXADV-6327.B).
        updateTreeNode(prev, cdmsId, (n) => ({ ...n, children: childNodes, isLeaf: childNodes.length === 0 })),
      );
      if (childNodes.length === 0) togliEspanse((k) => k === cdmsId);
    } catch {
      // ignore
    }
  }, [aggiornaAlberi, togliEspanse]);

  // Context menu actions
  const handleNewFolder = useCallback(
    (parentNode: DataNode) => {
      setRiquadroAperto(false);
      let folderName = '';
      const dialog = modal.confirm({
        title: 'Nuova cartella',
        content: (
          <Input
            placeholder="Nome cartella"
            autoFocus
            onChange={(e) => { folderName = e.target.value; }}
            onPressEnter={() => dialog?.destroy()}
          />
        ),
        okText: 'Crea',
        cancelText: 'Annulla',
        footer: annullaADestra,
        onOk: async () => {
          if (!folderName.trim()) return;
          const parentId = String(parentNode.key);
          const resp = await api.cdmsExec('newdir', { path: parentId, text: folderName.trim() });
          if (resp.error) {
            feedback.error(resp.error);
          } else {
            // Expand parent and reload children
            // Si apre la madre solo nell'albero mostrato: il filtro non lascia espansioni
            // nell'albero normale.
            if (inFiltro) setFiltrato((f) => f && (f.espanse.includes(parentId) ? f : { ...f, espanse: [...f.espanse, parentId] }));
            else setExpandedKeys((prev) => prev.includes(parentId) ? prev : [...prev, parentId]);
            await reloadNode(parentId);
          }
        },
      });
    },
    [reloadNode, feedback, modal, inFiltro],
  );

  const handleRename = useCallback(
    (node: DataNode) => {
      setRiquadroAperto(false);
      let newName = String(node.title);
      const dialog = modal.confirm({
        title: 'Rinomina cartella',
        content: (
          <Input
            defaultValue={newName}
            autoFocus
            onChange={(e) => { newName = e.target.value; }}
            onPressEnter={() => dialog?.destroy()}
          />
        ),
        okText: 'Rinomina',
        cancelText: 'Annulla',
        footer: annullaADestra,
        onOk: async () => {
          if (!newName.trim()) return;
          const nodeId = String(node.key);
          const resp = await api.cdmsExec('rename', { path: nodeId, newname: newName.trim() });
          if (resp.error) {
            feedback.error(resp.error);
          } else {
            // Update title locally
            aggiornaAlberi((prev) =>
              updateTreeNode(prev, node.key, (n) => ({ ...n, title: newName.trim() })),
            );
          }
        },
      });
    },
    [feedback, modal, aggiornaAlberi],
  );

  const handleDelete = useCallback(
    (node: DataNode) => {
      setRiquadroAperto(false);
      modal.confirm({
        title: 'Elimina cartella',
        content: `Eliminare la cartella "${node.title}"?`,
        okText: 'Elimina',
        okButtonProps: { danger: true },
        cancelText: 'Annulla',
        footer: annullaADestra,
        onOk: async () => {
          const nodeId = String(node.key);
          const resp = await api.cdmsExec('delete', { path: nodeId });
          if (resp.error) {
            feedback.error(resp.error);
          } else {
            // Ogni albero col suo calcolo: una madre svuotata nel filtro non e' vuota davvero.
            const normale = togliCartella(treeRef.current, node.key, false);
            setTreeData(normale.nodi);
            setExpandedKeys((prev) => prev.filter((k) => k !== node.key && !normale.svuotate.has(k)));
            setFiltrato((f) => {
              if (!f) return f;
              const r = togliCartella(f.nodi, node.key, true);
              return { ...f, nodi: r.nodi, espanse: f.espanse.filter((k) => k !== node.key && !r.svuotate.has(k)) };
            });
          }
        },
      });
    },
    [feedback, modal],
  );

  const contextMenuItems = useMemo(() => {
    if (!contextMenu) return [];
    return [
      { key: 'newdir', icon: <PlusOutlined />, label: 'Nuova cartella', onClick: () => handleNewFolder(contextMenu.node) },
      { key: 'rename', icon: <EditOutlined />, label: 'Rinomina', onClick: () => handleRename(contextMenu.node) },
      { key: 'delete', icon: <DeleteOutlined />, label: 'Elimina', danger: true, onClick: () => handleDelete(contextMenu.node) },
    ];
  }, [contextMenu, handleNewFolder, handleRename, handleDelete]);

  const albero = (
    <div className={collapsed ? 'cdms-tree-container cdms-tree-riquadro' : 'cdms-tree-container'}>
      {/* "Aggiungi Albero" is not here but in the documentale app bar, next to
          the other documentale functions, as in the legacy client (SXADV-5790). */}
      <div style={{ padding: '0 12px 8px', display: 'flex', gap: 4 }}>
        <Input
          placeholder="Cerca cartelle..."
          prefix={<SearchOutlined />}
          allowClear
          value={filter}
          onChange={(e) => handleFilterChange(e.target.value)}
          size="small"
          style={{ flex: 1 }}
        />
      </div>
      {inFiltro && filtrato?.testo === testoFiltro && (filtrato.nodi.length === 0 || filtrato.troppi) && (
        <Typography.Text type="secondary" style={{ display: 'block', padding: '0 12px 8px', fontSize: 12 }}>
          {filtrato.nodi.length === 0
            ? 'Nessuna cartella trovata'
            : 'Mostro le prime 200 cartelle trovate: restringi la ricerca'}
        </Typography.Text>
      )}
      <div className="cdms-tree-content">
        <Tree
          showIcon
          treeData={displayData}
          expandedKeys={displayExpandedKeys}
          loadedKeys={displayLoadedKeys}
          selectedKeys={selectedKeys}
          onExpand={setEspanse}
          onSelect={onSelect}
          onRightClick={onRightClick}
          loadData={onLoadData}
          blockNode
        />
      </div>
      {contextMenu && (
        <Dropdown
          menu={{ items: contextMenuItems }}
          open
          trigger={[]}
          overlayStyle={{ position: 'fixed', left: contextMenu.x, top: contextMenu.y }}
        >
          <span style={{ position: 'fixed', left: contextMenu.x, top: contextMenu.y }} />
        </Dropdown>
      )}
    </div>
  );

  if (!collapsed) return albero;

  // Stesso albero, stesso stato (rami aperti, figli gia' caricati): il menu compresso
  // deve lasciare arrivare alle cartelle, come i sottomenu a comparsa del gestionale.
  return (
    <div style={{ textAlign: 'center', padding: '8px 0' }}>
      <Popover
        placement="rightTop"
        trigger="click"
        open={riquadroAperto}
        onOpenChange={setRiquadroAperto}
        arrow={false}
        content={albero}
      >
        <Button type="text" aria-label="Albero del documentale" icon={<FolderOutlined style={{ fontSize: 20 }} />} />
      </Popover>
    </div>
  );
};

export default CdmsTree;
