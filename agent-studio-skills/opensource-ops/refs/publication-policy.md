# Publication Policy

## REVIEW_REQUIRED

以下动作会改变公开外部状态，必须有 operator 对本次具体动作的明确批准：

- 创建/关闭公开 Issue；发布 Issue/PR 评论或 review。
- `git push` 到任何 remote；创建、更新或合并 PR。
- 以用户或组织身份发布 release、gist、discussion 或公告。

“继续”“做完它”“准备 PR”不自动等于批准公开发布。批准应能回答：目标仓库、动作类型、draft/内容范围。

## Before Asking for Approval

交付一个 review-ready packet：目标 repo/ref、diff/stat、测试/eval、风险、公开标题/正文、是否使用 bot/用户身份、回滚或撤回方式。

## Runtime Boundary

开源共建智能体子进程使用隔离 HOME，Provider 会移除 `GITHUB_TOKEN`、`GH_TOKEN`、`GITHUB_ENTERPRISE_TOKEN`、`SSH_AUTH_SOCK` 和 `GIT_ASKPASS`。因此默认只能产生本地 patch/draft；不要尝试绕过凭据隔离。

批准后由具备受控凭据的发布路径执行；如果当前 invocation 没有安全发布面，返回执行清单给 operator/发布 Agent，不要复制 token 到 prompt、repo、日志或临时文件。

## Allowed Without Approval

- 公开信息只读检索、clone/fetch public repo。
- 独立 worktree、代码/测试/docs/eval 的本地修改。
- 生成 Issue/PR/comment draft、patch、benchmark 报告。
- 检查公开 CI/review 状态。
