"""Which breaks no longer match exactly once, have an empty new text, or change nothing. Run in the worktree."""
import sys
bad=0
for n,l in enumerate(open('scripts/mutants.tsv',encoding='utf8').read().split('\n'),1):
    if not l: continue
    p=l.split('\t')
    if len(p)!=4: print(n,'has',len(p),'columns:',p); bad+=1; continue
    f,old,new,name=p
    c=open(f,encoding='utf8').read().count(old)
    if c!=1 or not new or not name or old==new: print(n,f'x{c}',repr(old),'->',repr(new),'|',name); bad+=1
print('stale:',bad)
