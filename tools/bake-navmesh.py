"""Bake wall and prop clearance into the walkable terrain.

Run with Python, NumPy, SciPy and Shapely >= 2.1 to regenerate assets/Walkable.glb.
The rendered island, including the open doorway, is not modified.
"""
import json
import struct
from collections import defaultdict
from pathlib import Path

import numpy as np
from scipy.spatial.transform import Rotation
from shapely import MultiPoint, MultiLineString, Polygon, constrained_delaunay_triangles, get_parts, union_all


def meshes(name, assets):
    doc = json.loads((assets / (name + '.gltf')).read_text())
    buffers = [(assets / buf['uri']).read_bytes() for buf in doc['buffers']]
    def accessor(i):
        a = doc['accessors'][i]
        v = doc['bufferViews'][a['bufferView']]
        n = {'SCALAR':1,'VEC3':3}[a['type']]
        t = {5121:'u1',5123:'<u2',5125:'<u4',5126:'<f4'}[a['componentType']]
        return np.frombuffer(buffers[v['buffer']],t,count=a['count']*n,offset=v.get('byteOffset',0)+a.get('byteOffset',0)).reshape(-1,n)
    def visit(i,m):
        node=doc['nodes'][i]
        local=np.eye(4)
        local[:3,:3]=Rotation.from_quat(node.get('rotation',[0,0,0,1])).as_matrix()*node.get('scale',[1,1,1])
        local[:3,3]=node.get('translation',[0,0,0])
        m=m@local
        if 'mesh' in node:
            for prim in doc['meshes'][node['mesh']]['primitives']:
                p=accessor(prim['attributes']['POSITION']) @ m[:3,:3].T + m[:3,3]
                yield p[accessor(prim['indices']).ravel()].reshape(-1,3,3)
        for child in node.get('children',[]):
            yield from visit(child,m)
    for i in doc['scenes'][doc['scene']]['nodes']:
        yield doc['nodes'][i]['name'],np.concatenate(list(visit(i,np.eye(4))))
def section(tris,h):
    segments=[]
    for tri in tris:
        pts=[]
        for a,b in zip(tri,np.roll(tri,1,axis=0)):
            if (a[1]>h)!=(b[1]>h):
                pts.append((a+(b-a)*((h-a[1])/(b[1]-a[1])))[[0,2]])
        if len(pts)==2: segments.append(pts)
    return MultiLineString(segments)

def hull(tris):
    return MultiPoint(tris.reshape(-1,3)[:,[0,2]]).convex_hull

def projection(tris):
    # Project each face, not the whole object's convex hull (tables wrap around the walls).
    faces = [Polygon(t[:,[0,2]]) for t in tris]
    return union_all([p for p in faces if p.area > 1e-8])

def blockers(assets):
    for name,tris in meshes('CCollideOnly',assets):
        if name.startswith('Building') or name=='Windows':
            # Slice the walls, not their bounding boxes: leave openings and floor clear.
            heights=[.24,.5,.86,1.25,1.65] if name in ('Building1','Building2','Building8','Building9') else [.86,1.25,1.65]
            yield name,union_all([section(tris,y) for y in heights]).buffer(.25,quad_segs=2)
        elif name.startswith('Tree'):
            # Ignore branches and leaves above the trunk.
            yield name,union_all([section(tris,y) for y in [.18,.45]]).buffer(.25,quad_segs=2)
        elif name == 'Rock01':
            continue
        elif name.startswith(('Table','Rock','Plant')) or name in ('Closet','Pool','Ladder'):
            # These props have solid footprints; keep their upper surfaces off the navmesh.
            yield name,projection(tris[tris[:,:,1].min(axis=1)<1.35]).buffer(.25,quad_segs=2)
    for model in ('Bench','Chair','ContainerFloating','CPhysical'):
        for name,tris in meshes(model,assets):
            if model!='CPhysical' or name.startswith(('Container','Pot0','Bucket')):
                yield name,hull(tris).buffer(.25,quad_segs=2)

assets = Path(__file__).resolve().parents[1] / 'assets'
terrain = next(meshes('EarthNavmesh', assets))[1]
solid = union_all([g for _, g in blockers(assets)]).simplify(.045)
verts, faces = {}, []
for tri in terrain:
    plane = np.linalg.solve(np.c_[tri[:,0], tri[:,2], np.ones(3)], tri[:,1])
    region = Polygon(tri[:,[0,2]]).difference(solid)
    for part in get_parts(region):
        if not isinstance(part, Polygon) or part.area < 1e-8:
            continue
        for face in get_parts(constrained_delaunay_triangles(part)):
            points = np.array(face.exterior.coords[:3])
            if face.exterior.is_ccw:
                points = points[::-1]
            ids = []
            for x,z in points:
                v = tuple(round(float(c), 5) for c in (x, x*plane[0]+z*plane[1]+plane[2], z))
                ids.append(verts.setdefault(v,len(verts)))
            if len(set(ids)) == 3:
                faces.append(ids)

def chunk(kind, b, pad):
    b += pad*((-len(b))%4)
    return struct.pack('<I4s',len(b),kind)+b

# Remove tiny closed pockets inside wall trim and between props. Keep the
# one surface connected to the spawn (the largest component by area).
points = np.array(list(verts), dtype='<f4')
adjacent = defaultdict(list)
for i, face in enumerate(faces):
    for a, b in zip(face, face[1:] + face[:1]):
        adjacent[tuple(sorted((a, b)))].append(i)
neighbors = [set() for _ in faces]
for shared in adjacent.values():
    for i in shared:
        neighbors[i].update(shared)
remaining = set(range(len(faces)))
best = []
best_area = 0
while remaining:
    queue = [remaining.pop()]
    component = list(queue)
    for i in queue:
        for j in sorted(neighbors[i] & remaining):
            remaining.remove(j)
            queue.append(j)
            component.append(j)
    triangles = points[np.array(faces)[component]][:,:,[0,2]]
    u = triangles[:,1] - triangles[:,0]
    v = triangles[:,2] - triangles[:,0]
    area = np.abs(u[:,0]*v[:,1] - u[:,1]*v[:,0]).sum()
    if area > best_area:
        best, best_area = component, area
used, idx = np.unique(np.array(faces)[sorted(best)], return_inverse=True)
pos = points[used]
idx = idx.astype('<u2')
doc = {
    'asset':{'version':'2.0','generator':'Greenhouse collision bake'},
    'scene':0,'scenes':[{'nodes':[0]}],'nodes':[{'mesh':0}],
    'meshes':[{'primitives':[{'attributes':{'POSITION':0},'indices':1}]}],
    'buffers':[{'byteLength':pos.nbytes+idx.nbytes}],
    'bufferViews':[{'buffer':0,'byteLength':pos.nbytes,'target':34962},
                   {'buffer':0,'byteOffset':pos.nbytes,'byteLength':idx.nbytes,'target':34963}],
    'accessors':[{'bufferView':0,'componentType':5126,'count':len(pos),'type':'VEC3',
                  'min':pos.min(axis=0).tolist(),'max':pos.max(axis=0).tolist()},
                 {'bufferView':1,'componentType':5123,'count':idx.size,'type':'SCALAR'}]
}
data = chunk(b'JSON',json.dumps(doc,separators=(',',':')).encode(),b' ')
data += chunk(b'BIN\0',pos.tobytes()+idx.tobytes(),b'\0')
(assets/'Walkable.glb').write_bytes(struct.pack('<4sII',b'glTF',2,12+len(data))+data)
print(len(pos),'vertices;',idx.size//3,'triangles')
