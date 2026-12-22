import { Button, Input, Modal } from "antd";
import { CopyCheck, Search } from "lucide-react";
import { useState } from "react";
import { evidenceFor, comparePassages, type Pair } from "./evidence";
import { excerpt, type NoteDraft, type Passage } from "./notes";
import "./evidence.css";

type Cite = (row: Passage, clip: NoteDraft) => void;

function Compare({
  pairs,
  focus,
  cite,
  close,
}: {
  pairs: Pair[];
  focus?: Passage;
  cite: Cite;
  close: () => void;
}) {
  const [index, show] = useState(0);
  const pair = pairs[index];
  return (
    <Modal
      open
      centered
      width={820}
      title={focus ? "相近段落" : "段落查重"}
      onCancel={close}
      className="kn-compare"
      footer={
        <div className="kn-actions">
          {pairs.length > 1 && (
            <>
              <Button disabled={!index} onClick={() => show(index - 1)}>
                上一组
              </Button>
              <span aria-live="polite">
                {index + 1} / {pairs.length}
              </span>
              <Button disabled={index === pairs.length - 1} onClick={() => show(index + 1)}>
                下一组
              </Button>
            </>
          )}
          <Button onClick={close}>关闭</Button>
        </div>
      }
    >
      <p>
        {focus
          ? "将当前段落与本次读取的其他段落逐一核对。"
          : "先找相同正文，再按段首或段尾相同的字词筛查相近段落。"}
        仅作对照，不会合并或修改笔记。
      </p>
      {pair ? (
        <div key={index}>
          <strong>{pair.equal ? "正文相同" : "措辞相近，请核对数字、条件和例外"}</strong>
          <div className="kn-pair">
            {[pair.left, pair.right].map((row, i) => {
              const quote = excerpt(row)!;
              return (
                <div key={i}>
                  <small>{quote.reference}</small>
                  <blockquote>{quote.fact}</blockquote>
                  <Button
                    onClick={() => {
                      close();
                      cite(row, quote);
                    }}
                  >
                    引用此段
                  </Button>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div role="status">本次未找到相同或措辞相近的段落。</div>
      )}
    </Modal>
  );
}

export function EvidenceTools({ rows, cite, current }: { rows: Passage[]; cite: Cite; current?: Passage }) {
  const [question, ask] = useState("");
  const [hits, reply] = useState<ReturnType<typeof evidenceFor>>();
  const [comparison, show] = useState<{ pairs: Pair[]; focus?: Passage }>();
  function lookup() {
    if (question.trim()) reply(evidenceFor(rows, question));
  }
  return (
    <section className="kn-evidence" aria-label="从原库查找依据">
      <div className="kn-actions">
        <Input
          allowClear
          maxLength={180}
          value={question}
          prefix={<Search size={15} />}
          aria-label="问题或方法片段"
          placeholder="输入问题或方法片段，例如交接时要核对哪些信息？"
          onChange={(e) => {
            ask(e.target.value);
            reply(undefined);
          }}
          onPressEnter={(e) => {
            if (!e.nativeEvent.isComposing && e.keyCode !== 229) lookup();
          }}
        />
        <Button type="primary" onClick={lookup} disabled={!question.trim()}>
          查找依据
        </Button>
        <Button icon={<CopyCheck size={15} />} onClick={() => show({ pairs: comparePassages(rows) })}>
          段落查重
        </Button>
        {current && (
          <Button
            title={"对照当前选中的段落 · " + current.path + " 第 " + current.firstLine + " 行"}
            onClick={() => show({ pairs: comparePassages(rows, current), focus: current })}
          >
            相近段落
          </Button>
        )}
      </div>
      <small>仅在本页按字词查找原文，最多显示 8 条。问题和笔记不上传，引用前请核对上下文。</small>
      {hits && (
        <div className="kn-evidence-list" role="status">
          {hits.length ? (
            hits.map(({ row, quote }, i) => (
              <div key={i}>
                <div>
                  <small>{quote.reference}</small>
                  <blockquote>{quote.fact}</blockquote>
                </div>
                <Button onClick={() => cite(row, quote)}>引用原句</Button>
              </div>
            ))
          ) : (
            <p>不确定。本次读取的正文中未找到足够匹配的依据。可换用原文中的关键词再查。</p>
          )}
        </div>
      )}
      {comparison && <Compare {...comparison} cite={cite} close={() => show(undefined)} />}
    </section>
  );
}
