// 整合工作看板：一塊看板看全部工作，依工作排、不依 Agent 排。哪個 AI 做的只當備註。
import { AlertCircle, ExternalLink } from 'lucide-react';
import { Link } from '../router';
import { PageHeader } from '../layout';
import { DataSourceNote } from '../components/ui';
import { AiContactPanel } from './ai-contact';
import { OutreachPanel } from './outreach';
import { DispatchPanel } from './dispatch';
import { CoordinatorPanel, useCoordinator } from './coordinator';
import { BOARD_AS_OF, BOARD_COLUMNS, BOARD_ITEMS, blockedOnMichael, itemsInColumn, type BoardItem, type BoardLink } from '../board/items';

function ItemLink({ link }: { link: BoardLink }) {
  if (link.href.startsWith('#')) return <a href={link.href} className="boardLink">{link.label}</a>;
  if (link.href.startsWith('/')) return <Link to={link.href} className="boardLink">{link.label}</Link>;
  return <a href={link.href} className="boardLink" target="_blank" rel="noreferrer">{link.label}<ExternalLink size={13} aria-hidden="true" /></a>;
}

function BoardCard({ item }: { item: BoardItem }) {
  return (
    <article className={item.blockedOnMichael ? 'boardCard blocked' : 'boardCard'} data-testid={'board-item-' + item.id}>
      <h3>{item.title}</h3>
      {item.blockedOnMichael && <p className="boardBlocked"><AlertCircle size={14} aria-hidden="true" />卡在你：{item.michaelAction}</p>}
      <p className="boardStatus">{item.status}</p>
      <p className="boardNext"><strong>下一步：</strong>{item.next}</p>
      {item.links.length > 0 && <div className="boardLinks">{item.links.map((link) => <ItemLink key={link.href} link={link} />)}</div>}
      {item.note && <p className="boardNote">備註：{item.note}</p>}
    </article>
  );
}

export function BoardPage() {
  const waiting = blockedOnMichael();
  const coordinator = useCoordinator();
  return (
    <div className="v2Page">
      <PageHeader eyebrow="MOLTIAI 整合看板" title="整合工作看板" description="全部工作放在同一塊看板，依工作排，不依 Agent 排。派工與收回報都由金總經理統一處理。"
        actions={<><a className="secondaryButton" href="#dispatch">直接交派工作</a><a className="secondaryButton" href="#outreach">產品開發信</a></>} />
      <section className="boardSummary" aria-label="摘要">
        <div><strong>{BOARD_ITEMS.length}</strong><span>件工作</span></div>
        <div className="warn"><strong>{waiting.length}</strong><span>件卡在你</span></div>
        {BOARD_COLUMNS.map((column) => <div key={column.id}><strong>{itemsInColumn(column.id).length}</strong><span>{column.label}</span></div>)}
      </section>
      <CoordinatorPanel ctl={coordinator} />
      <DispatchPanel coordinator={coordinator.state.status === 'ready' ? coordinator.state.coordinator : undefined} />
      <AiContactPanel />
      <div className="boardColumns" data-testid="board-columns">
        {BOARD_COLUMNS.map((column) => (
          <section key={column.id} className="boardColumn" aria-label={column.label} data-testid={'board-column-' + column.id}>
            <h2>{column.label}<span>{itemsInColumn(column.id).length}</span></h2>
            {itemsInColumn(column.id).length === 0 ? <p className="boardEmpty">目前沒有</p> : itemsInColumn(column.id).map((item) => <BoardCard key={item.id} item={item} />)}
          </section>
        ))}
      </div>
      <OutreachPanel />
      <DataSourceNote source="金總經理統整的工作狀態（不含客戶個資）" asOf={BOARD_AS_OF} />
    </div>
  );
}
